// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC4626} from "@openzeppelin/contracts/token/ERC20/extensions/ERC4626.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";

/// @notice EIP-3009 (USDC-style) signed transfers. tUSD8 on Aevum implements this.
interface IERC3009 {
    function receiveWithAuthorization(
        address from,
        address to,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external;
}

/// @title Float: credit lines for AI agents
/// @notice Lenders deposit tUSD8 into an ERC-4626 pool. An agent's owner opens a credit line: posts
///         first-loss collateral, allowlists merchants and caps each draw. The agent key can only
///         `draw`, which pays an allowlisted merchant straight from the pool and starts a billing cycle.
///         Repaying on time grows the agent's on-chain credit ceiling. Unpaid past due + grace, anyone
///         can mark the line defaulted: collateral goes to lenders, the rest is written off.
/// @dev Effective limit = min(underwriter approval, on-chain reputation ceiling, collateral x leverage).
///      The underwriter prices risk off-chain (limit, fee, term) and signs an EIP-712 approval, but it
///      can never lend past the ceiling the agent has earned on-chain.
///      Accounting: totalAssets = idle cash (excluding collateral) + outstanding principal. Fees count
///      only once paid, so the share price never includes income that hasn't arrived.
contract Float is ERC4626, EIP712, Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    enum Status {
        None,
        Active,
        Frozen,
        Closed,
        Defaulted
    }

    struct Line {
        address owner;
        Status status;
        uint64 expiresAt; // no draws after this
        uint64 dueAt; // 0 when no billing cycle is open
        uint64 approvalValidUntil; // no draws after this; forces re-underwriting
        uint16 feeBps; // fee charged on each draw, from the latest approval
        uint32 term; // seconds from a cycle's first draw to its due date
        uint128 perDrawCap;
        uint128 approvedLimit;
        uint128 collateral;
        uint128 principal; // owed in the open cycle
        uint128 fees; // owed in the open cycle
        uint128 cycleDrawn; // total drawn in the open cycle
    }

    /// @notice An agent's credit history. Follows the agent address across lines.
    struct Record {
        uint64 cyclesOnTime;
        uint64 cyclesLate;
        uint64 defaults;
        uint128 repaidOnTime; // principal of cycles repaid in full by their due date
    }

    bytes32 public constant APPROVAL_TYPEHASH = keccak256(
        "CreditApproval(address agent,uint256 limit,uint16 feeBps,uint32 term,uint64 validUntil,uint256 nonce)"
    );

    uint16 public constant MAX_FEE_BPS = 2_000; // 20% per cycle, hard cap whatever the underwriter signs
    uint32 public constant MIN_TERM = 60;
    uint32 public constant MAX_TERM = 90 days;

    /// Ceiling for an agent with no history.
    uint128 public immutable baseCeiling;
    /// Ceiling grows by this share (bps) of principal repaid on time.
    uint16 public immutable growthBps;
    /// Ceiling never exceeds this.
    uint128 public immutable maxCeiling;
    /// Limit is at most collateral x this.
    uint8 public immutable maxLeverage;
    /// Time after the due date before anyone can mark a line defaulted.
    uint32 public immutable gracePeriod;

    address public underwriter;
    uint256 public totalOutstanding; // principal lent out, all lines
    uint256 public totalCollateral; // collateral held, all lines

    mapping(address agent => Line) private _lines;
    mapping(address agent => Record) private _records;
    mapping(address agent => uint256) public approvalNonce;
    mapping(address agent => mapping(address merchant => bool)) public isMerchantAllowed;

    event UnderwriterSet(address indexed underwriter);
    event LineOpened(address indexed agent, address indexed owner, uint256 collateral, uint256 perDrawCap, uint64 expiresAt);
    event LineUpdated(address indexed agent, uint256 perDrawCap, uint64 expiresAt);
    event MerchantSet(address indexed agent, address indexed merchant, bool allowed);
    event CollateralChanged(address indexed agent, uint256 collateral);
    event ApprovalApplied(address indexed agent, uint256 limit, uint16 feeBps, uint32 term, uint64 validUntil, uint256 nonce);
    event Drawn(
        address indexed agent, address indexed merchant, uint256 amount, uint256 fee, bytes32 indexed ref, uint64 dueAt
    );
    event Repaid(address indexed agent, address indexed payer, uint256 amount, uint256 principalLeft, uint256 feesLeft);
    event CycleClosed(address indexed agent, bool onTime, uint256 drawn, uint256 newCeiling);
    event Frozen(address indexed agent);
    event Unfrozen(address indexed agent);
    event LineClosed(address indexed agent, uint256 collateralReturned);
    event Defaulted(address indexed agent, uint256 collateralSeized, uint256 principalWrittenOff);

    error ZeroAddress();
    error ZeroAmount();
    error NotLineOwner();
    error AgentIsOwner();
    error LineNotOpenable(Status status);
    error LineNotActive(Status status);
    error LineExpired();
    error ApprovalExpired();
    error MerchantNotAllowed(address merchant);
    error OverPerDrawCap(uint256 amount, uint256 cap);
    error OverLimit(uint256 wanted, uint256 limit);
    error CycleOverdue(uint64 dueAt);
    error InsufficientLiquidity(uint256 wanted, uint256 available);
    error BadSignature();
    error BadTerms();
    error NothingOwed();
    error Overpay(uint256 amount, uint256 owed);
    error HasDebt();
    error NotDefaultable();
    error UndercollateralizedAfter();

    constructor(
        IERC20 asset_,
        address underwriter_,
        uint128 baseCeiling_,
        uint16 growthBps_,
        uint128 maxCeiling_,
        uint8 maxLeverage_,
        uint32 gracePeriod_
    ) ERC20("Float LP tUSD8", "fUSD8") ERC4626(asset_) EIP712("Float", "1") Ownable(msg.sender) {
        if (address(asset_) == address(0) || underwriter_ == address(0)) revert ZeroAddress();
        if (maxLeverage_ == 0 || maxCeiling_ < baseCeiling_) revert BadTerms();
        underwriter = underwriter_;
        baseCeiling = baseCeiling_;
        growthBps = growthBps_;
        maxCeiling = maxCeiling_;
        maxLeverage = maxLeverage_;
        gracePeriod = gracePeriod_;
        emit UnderwriterSet(underwriter_);
    }

    // ------------------------------------------------------------------ admin

    function setUnderwriter(address underwriter_) external onlyOwner {
        if (underwriter_ == address(0)) revert ZeroAddress();
        underwriter = underwriter_;
        emit UnderwriterSet(underwriter_);
    }

    // ------------------------------------------------------------------ pool (ERC-4626)

    /// @notice Lent-out principal counts as an asset; collateral and unpaid fees do not.
    function totalAssets() public view override returns (uint256) {
        return idleLiquidity() + totalOutstanding;
    }

    /// @notice Cash the pool can lend or pay out to lenders right now.
    function idleLiquidity() public view returns (uint256) {
        return IERC20(asset()).balanceOf(address(this)) - totalCollateral;
    }

    /// @dev Lenders can only take out idle cash, never money that is lent out or posted as collateral.
    function maxWithdraw(address holder) public view override returns (uint256) {
        return Math.min(super.maxWithdraw(holder), idleLiquidity());
    }

    function maxRedeem(address holder) public view override returns (uint256) {
        return Math.min(super.maxRedeem(holder), _convertToShares(idleLiquidity(), Math.Rounding.Floor));
    }

    // ------------------------------------------------------------------ owner: lines

    /// @notice Open a credit line for `agent`, posting `collateral` as first loss.
    /// @dev The agent must be a separate key from the owner: it gets draw rights only.
    function openLine(
        address agent,
        uint256 collateral,
        uint128 perDrawCap,
        uint64 expiresAt,
        address[] calldata merchants
    ) external nonReentrant {
        if (agent == address(0)) revert ZeroAddress();
        if (agent == msg.sender) revert AgentIsOwner();
        if (perDrawCap == 0) revert ZeroAmount();
        if (expiresAt <= block.timestamp) revert LineExpired();
        Line storage l = _lines[agent];
        if (l.status == Status.Closed) {
            if (l.owner != msg.sender) revert NotLineOwner();
        } else if (l.status != Status.None) {
            revert LineNotOpenable(l.status);
        }

        l.owner = msg.sender;
        l.status = Status.Active;
        l.perDrawCap = perDrawCap;
        l.expiresAt = expiresAt;
        for (uint256 i = 0; i < merchants.length; i++) {
            _setMerchant(agent, merchants[i], true);
        }
        if (collateral > 0) _addCollateral(l, agent, collateral);
        emit LineOpened(agent, msg.sender, l.collateral, perDrawCap, expiresAt);
    }

    function updateLine(address agent, uint128 perDrawCap, uint64 expiresAt) external {
        Line storage l = _ownedLine(agent);
        if (perDrawCap == 0) revert ZeroAmount();
        l.perDrawCap = perDrawCap;
        l.expiresAt = expiresAt;
        emit LineUpdated(agent, perDrawCap, expiresAt);
    }

    function setMerchant(address agent, address merchant, bool allowed) external {
        _ownedLine(agent);
        _setMerchant(agent, merchant, allowed);
    }

    function addCollateral(address agent, uint256 amount) external nonReentrant {
        Line storage l = _ownedLine(agent);
        if (l.status == Status.Defaulted || l.status == Status.Closed) revert LineNotActive(l.status);
        if (amount == 0) revert ZeroAmount();
        _addCollateral(l, agent, amount);
    }

    /// @notice Take collateral back, as long as what's left still covers the debt at max leverage.
    function withdrawCollateral(address agent, uint256 amount) external nonReentrant {
        Line storage l = _ownedLine(agent);
        if (amount == 0) revert ZeroAmount();
        uint256 left = l.collateral - amount; // reverts if amount > collateral
        if (left * maxLeverage < uint256(l.principal) + l.fees) revert UndercollateralizedAfter();
        l.collateral = uint128(left);
        totalCollateral -= amount;
        IERC20(asset()).safeTransfer(msg.sender, amount);
        emit CollateralChanged(agent, left);
    }

    /// @notice Stop all draws at once. Repayments still work.
    function freeze(address agent) external {
        Line storage l = _ownedLine(agent);
        if (l.status != Status.Active) revert LineNotActive(l.status);
        l.status = Status.Frozen;
        emit Frozen(agent);
    }

    function unfreeze(address agent) external {
        Line storage l = _ownedLine(agent);
        if (l.status != Status.Frozen) revert LineNotActive(l.status);
        l.status = Status.Active;
        emit Unfrozen(agent);
    }

    /// @notice Close a line with nothing owed and get the collateral back. The agent's record stays.
    function closeLine(address agent) external nonReentrant {
        Line storage l = _ownedLine(agent);
        if (l.status != Status.Active && l.status != Status.Frozen) revert LineNotActive(l.status);
        if (l.principal != 0 || l.fees != 0) revert HasDebt();
        uint256 c = l.collateral;
        l.collateral = 0;
        l.status = Status.Closed;
        l.approvedLimit = 0;
        l.approvalValidUntil = 0;
        totalCollateral -= c;
        if (c > 0) IERC20(asset()).safeTransfer(msg.sender, c);
        emit LineClosed(agent, c);
    }

    // ------------------------------------------------------------------ underwriter approvals

    /// @notice Apply a credit approval the underwriter signed. Anyone can submit it.
    /// @dev The nonce must equal `approvalNonce(agent)`, so an older (maybe larger) approval can't be replayed.
    function applyApproval(
        address agent,
        uint128 limit,
        uint16 feeBps,
        uint32 term,
        uint64 validUntil,
        bytes calldata signature
    ) external {
        Line storage l = _lines[agent];
        if (l.status != Status.Active && l.status != Status.Frozen) revert LineNotActive(l.status);
        if (validUntil < block.timestamp) revert ApprovalExpired();
        if (limit == 0 || feeBps > MAX_FEE_BPS || term < MIN_TERM || term > MAX_TERM) revert BadTerms();
        uint256 nonce = approvalNonce[agent];
        bytes32 digest = approvalDigest(agent, limit, feeBps, term, validUntil, nonce);
        if (ECDSA.recover(digest, signature) != underwriter) revert BadSignature();

        approvalNonce[agent] = nonce + 1;
        l.approvedLimit = limit;
        l.feeBps = feeBps;
        l.term = term;
        l.approvalValidUntil = validUntil;
        emit ApprovalApplied(agent, limit, feeBps, term, validUntil, nonce);
    }

    function approvalDigest(
        address agent,
        uint256 limit,
        uint16 feeBps,
        uint32 term,
        uint64 validUntil,
        uint256 nonce
    ) public view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(APPROVAL_TYPEHASH, agent, limit, feeBps, term, validUntil, nonce)));
    }

    // ------------------------------------------------------------------ agent: draw

    /// @notice Pay `merchant` on credit. Only the agent key can call this, and the money goes straight
    ///         to the merchant, never to the agent.
    /// @param ref Your reference (invoice or order id), echoed in the `Drawn` event.
    function draw(address merchant, uint256 amount, bytes32 ref) external nonReentrant {
        address agent = msg.sender;
        Line storage l = _lines[agent];
        if (l.status != Status.Active) revert LineNotActive(l.status);
        if (block.timestamp >= l.expiresAt) revert LineExpired();
        if (block.timestamp > l.approvalValidUntil) revert ApprovalExpired();
        if (!isMerchantAllowed[agent][merchant]) revert MerchantNotAllowed(merchant);
        if (amount == 0) revert ZeroAmount();
        if (amount > l.perDrawCap) revert OverPerDrawCap(amount, l.perDrawCap);
        if (l.dueAt != 0 && block.timestamp > l.dueAt) revert CycleOverdue(l.dueAt);
        uint256 limit = creditLimit(agent);
        if (uint256(l.principal) + amount > limit) revert OverLimit(uint256(l.principal) + amount, limit);
        uint256 cash = idleLiquidity();
        if (amount > cash) revert InsufficientLiquidity(amount, cash);

        uint256 fee = Math.mulDiv(amount, l.feeBps, 10_000, Math.Rounding.Ceil);
        if (l.dueAt == 0) l.dueAt = uint64(block.timestamp) + l.term;
        uint128 amt = SafeCast.toUint128(amount);
        l.principal += amt;
        l.fees += SafeCast.toUint128(fee);
        l.cycleDrawn += amt;
        totalOutstanding += amount;

        IERC20(asset()).safeTransfer(merchant, amount);
        emit Drawn(agent, merchant, amount, fee, ref, l.dueAt);
    }

    // ------------------------------------------------------------------ repay

    /// @notice Repay `amount` of `agent`'s debt from your own approved tokens. Fees are paid first.
    function repay(address agent, uint256 amount) external nonReentrant {
        _checkRepay(agent, amount);
        IERC20(asset()).safeTransferFrom(msg.sender, address(this), amount);
        _applyRepayment(agent, msg.sender, amount);
    }

    /// @notice An EIP-3009 `ReceiveWithAuthorization` signed by `from`, with `to` = this contract.
    struct Authorization {
        address from;
        uint256 validAfter;
        uint256 validBefore;
        bytes32 salt;
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    /// @notice Repay with an EIP-3009 signature from `auth.from` (gasless for the payer; a relayer submits).
    /// @dev The signed nonce must be `repayNonce(agent, auth.salt)`, binding the signature to this agent's line.
    function repayWithAuthorization(address agent, uint256 amount, Authorization calldata auth)
        external
        nonReentrant
    {
        _checkRepay(agent, amount);
        IERC3009(asset()).receiveWithAuthorization(
            auth.from,
            address(this),
            amount,
            auth.validAfter,
            auth.validBefore,
            repayNonce(agent, auth.salt),
            auth.v,
            auth.r,
            auth.s
        );
        _applyRepayment(agent, auth.from, amount);
    }

    function repayNonce(address agent, bytes32 salt) public view returns (bytes32) {
        return keccak256(abi.encode(address(this), agent, salt));
    }

    // ------------------------------------------------------------------ default

    /// @notice Anyone can call this once a cycle is unpaid past its due date plus the grace period.
    ///         Collateral covers the debt first (and goes to lenders); any excess goes back to the owner.
    function markDefault(address agent) external nonReentrant {
        Line storage l = _lines[agent];
        if (l.status != Status.Active && l.status != Status.Frozen) revert NotDefaultable();
        if (l.dueAt == 0 || block.timestamp <= uint256(l.dueAt) + gracePeriod) revert NotDefaultable();

        uint256 owed = uint256(l.principal) + l.fees;
        uint256 collateral = l.collateral;
        uint256 seized = Math.min(collateral, owed);
        uint256 refund = collateral - seized;
        uint256 writtenOff = l.principal;

        totalOutstanding -= writtenOff;
        totalCollateral -= collateral; // seized part stays in the pool as cash
        l.collateral = 0;
        l.principal = 0;
        l.fees = 0;
        l.cycleDrawn = 0;
        l.dueAt = 0;
        l.status = Status.Defaulted;
        _records[agent].defaults += 1;

        if (refund > 0) IERC20(asset()).safeTransfer(l.owner, refund);
        emit Defaulted(agent, seized, writtenOff);
    }

    // ------------------------------------------------------------------ views

    function lineOf(address agent) external view returns (Line memory) {
        return _lines[agent];
    }

    function recordOf(address agent) external view returns (Record memory) {
        return _records[agent];
    }

    /// @notice What the agent's history allows, whatever the underwriter signs.
    /// @dev base + growthBps of principal repaid on time, divided by (1 + late cycles), capped.
    ///      Any default drops it to zero for good.
    function ceilingOf(address agent) public view returns (uint256) {
        Record memory r = _records[agent];
        if (r.defaults > 0) return 0;
        uint256 c = uint256(baseCeiling) + Math.mulDiv(r.repaidOnTime, growthBps, 10_000);
        c = c / (1 + uint256(r.cyclesLate));
        return Math.min(c, maxCeiling);
    }

    /// @notice min(underwriter approval, on-chain ceiling, collateral x leverage).
    function creditLimit(address agent) public view returns (uint256) {
        Line storage l = _lines[agent];
        return Math.min(Math.min(l.approvedLimit, ceilingOf(agent)), uint256(l.collateral) * maxLeverage);
    }

    /// @notice How much the agent can draw right now, before per-draw cap and pool liquidity.
    function availableCredit(address agent) external view returns (uint256) {
        uint256 limit = creditLimit(agent);
        uint256 p = _lines[agent].principal;
        return limit > p ? limit - p : 0;
    }

    function owedBy(address agent) public view returns (uint256) {
        Line storage l = _lines[agent];
        return uint256(l.principal) + l.fees;
    }

    // ------------------------------------------------------------------ internals

    function _ownedLine(address agent) private view returns (Line storage l) {
        l = _lines[agent];
        if (l.owner != msg.sender || l.status == Status.None) revert NotLineOwner();
    }

    function _setMerchant(address agent, address merchant, bool allowed) private {
        if (merchant == address(0)) revert ZeroAddress();
        isMerchantAllowed[agent][merchant] = allowed;
        emit MerchantSet(agent, merchant, allowed);
    }

    function _addCollateral(Line storage l, address agent, uint256 amount) private {
        IERC20(asset()).safeTransferFrom(msg.sender, address(this), amount);
        l.collateral += SafeCast.toUint128(amount);
        totalCollateral += amount;
        emit CollateralChanged(agent, l.collateral);
    }

    function _checkRepay(address agent, uint256 amount) private view {
        Line storage l = _lines[agent];
        if (l.status != Status.Active && l.status != Status.Frozen) revert LineNotActive(l.status);
        uint256 owed = uint256(l.principal) + l.fees;
        if (owed == 0) revert NothingOwed();
        if (amount == 0) revert ZeroAmount();
        if (amount > owed) revert Overpay(amount, owed);
    }

    function _applyRepayment(address agent, address payer, uint256 amount) private {
        Line storage l = _lines[agent];
        uint256 toFees = Math.min(amount, l.fees);
        uint256 toPrincipal = amount - toFees;
        l.fees -= uint128(toFees);
        l.principal -= uint128(toPrincipal);
        totalOutstanding -= toPrincipal;
        emit Repaid(agent, payer, amount, l.principal, l.fees);

        if (l.principal == 0 && l.fees == 0) {
            bool onTime = block.timestamp <= l.dueAt;
            uint256 drawn = l.cycleDrawn;
            Record storage r = _records[agent];
            if (onTime) {
                r.cyclesOnTime += 1;
                r.repaidOnTime += uint128(drawn);
            } else {
                r.cyclesLate += 1;
            }
            l.dueAt = 0;
            l.cycleDrawn = 0;
            emit CycleClosed(agent, onTime, drawn, ceilingOf(agent));
        }
    }
}
