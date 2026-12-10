// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Float} from "../src/Float.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";
import {Signing} from "./Signing.sol";

contract FloatTest is Test {
    MockUSD8 token;
    Float pool;

    address underwriter;
    uint256 underwriterKey;
    address owner;
    uint256 ownerKey;
    address agent = makeAddr("agent");
    address merchant = makeAddr("merchant");
    address otherMerchant = makeAddr("otherMerchant");
    address lender = makeAddr("lender");
    address relayer = makeAddr("relayer");
    address stranger = makeAddr("stranger");

    uint128 constant BASE = 2e6; // 2 tUSD8 for an agent with no history
    uint16 constant GROWTH = 5_000; // +50% of on-time repaid principal
    uint128 constant MAX_CEILING = 1_000e6;
    uint8 constant LEVERAGE = 5;
    uint32 constant GRACE = 1 days;

    uint16 constant FEE = 100; // 1%
    uint32 constant TERM = 7 days;

    function setUp() public {
        (underwriter, underwriterKey) = makeAddrAndKey("underwriter");
        (owner, ownerKey) = makeAddrAndKey("owner");
        token = new MockUSD8();
        pool = new Float(IERC20(address(token)), underwriter, BASE, GROWTH, MAX_CEILING, LEVERAGE, GRACE);

        token.mint(lender, 100e6);
        token.mint(owner, 50e6);
        vm.startPrank(lender);
        token.approve(address(pool), type(uint256).max);
        pool.deposit(100e6, lender);
        vm.stopPrank();
        vm.prank(owner);
        token.approve(address(pool), type(uint256).max);
    }

    // ------------------------------------------------------------------ helpers

    function _open(uint256 collateral, uint128 cap) internal {
        address[] memory m = new address[](1);
        m[0] = merchant;
        vm.prank(owner);
        pool.openLine(agent, collateral, cap, uint64(block.timestamp + 30 days), m);
    }

    function _sigApproval(uint128 limit, uint16 fee, uint32 term, uint64 validUntil, uint256 nonce, uint256 key)
        internal
        view
        returns (bytes memory)
    {
        bytes32 digest = pool.approvalDigest(agent, limit, fee, term, validUntil, nonce);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function _approve(uint128 limit) internal {
        uint64 until = uint64(block.timestamp + 30 days);
        bytes memory sig = _sigApproval(limit, FEE, TERM, until, pool.approvalNonce(agent), underwriterKey);
        pool.applyApproval(agent, limit, FEE, TERM, until, sig);
    }

    function _ready() internal {
        _open(4e6, 5e6); // collateral 4 -> leverage cap 20
        _approve(10e6);
    }

    function _draw(uint256 amount) internal {
        vm.prank(agent);
        pool.draw(merchant, amount, keccak256("invoice"));
    }

    // ------------------------------------------------------------------ happy path

    function test_fullCycle_onTime_growsCeilingAndPaysLenders() public {
        _ready();
        assertEq(pool.creditLimit(agent), BASE, "new agent limited by base ceiling");

        vm.expectEmit(true, true, true, true, address(pool));
        emit Float.Drawn(agent, merchant, 2e6, 0.02e6, keccak256("invoice"), uint64(block.timestamp + TERM));
        _draw(2e6);

        assertEq(token.balanceOf(merchant), 2e6, "merchant paid in full");
        assertEq(token.balanceOf(agent), 0, "agent never holds funds");
        assertEq(pool.owedBy(agent), 2.02e6);
        assertEq(pool.totalOutstanding(), 2e6);
        assertEq(pool.totalAssets(), 100e6, "fee not counted until paid");

        vm.warp(block.timestamp + 3 days);
        vm.prank(owner);
        pool.repay(agent, 2.02e6);

        Float.Record memory r = pool.recordOf(agent);
        assertEq(r.cyclesOnTime, 1);
        assertEq(r.repaidOnTime, 2e6);
        assertEq(pool.ceilingOf(agent), BASE + 1e6, "ceiling grew by 50% of repaid principal");
        assertEq(pool.owedBy(agent), 0);
        assertEq(pool.lineOf(agent).dueAt, 0, "cycle closed");
        assertEq(pool.totalAssets(), 100.02e6, "lenders earned the fee");
        assertGt(pool.convertToAssets(pool.balanceOf(lender)), 100e6);
    }

    function test_repay_partialPaysFeesFirst() public {
        _ready();
        _draw(2e6);
        vm.prank(owner);
        pool.repay(agent, 0.5e6);
        Float.Line memory l = pool.lineOf(agent);
        assertEq(l.fees, 0);
        assertEq(l.principal, 1.52e6);
        assertEq(pool.totalOutstanding(), 1.52e6);
        assertTrue(l.dueAt != 0, "cycle still open");
    }

    function test_repayWithAuthorization_gasless() public {
        _ready();
        _draw(2e6);
        bytes32 salt = keccak256("repay-1");
        uint256 deadline = block.timestamp + 1 hours;
        Signing.Auth memory a = Signing.Auth({
            from: owner,
            to: address(pool),
            value: 2.02e6,
            validAfter: 0,
            validBefore: deadline,
            nonce: pool.repayNonce(agent, salt)
        });
        (uint8 v, bytes32 r, bytes32 s) = Signing.signReceive(vm, ownerKey, token.DOMAIN_SEPARATOR(), a);

        vm.prank(relayer);
        pool.repayWithAuthorization(agent, 2.02e6, Float.Authorization(owner, 0, deadline, salt, v, r, s));
        assertEq(pool.owedBy(agent), 0);
        assertEq(pool.recordOf(agent).cyclesOnTime, 1);
    }

    function test_repayWithAuthorization_boundToAgent() public {
        _ready();
        _draw(2e6);
        // A signature made for another agent's line can't be used here: the nonce won't match.
        bytes32 salt = keccak256("repay-1");
        uint256 deadline = block.timestamp + 1 hours;
        Signing.Auth memory a = Signing.Auth({
            from: owner,
            to: address(pool),
            value: 2.02e6,
            validAfter: 0,
            validBefore: deadline,
            nonce: pool.repayNonce(makeAddr("otherAgent"), salt)
        });
        (uint8 v, bytes32 r, bytes32 s) = Signing.signReceive(vm, ownerKey, token.DOMAIN_SEPARATOR(), a);
        vm.prank(relayer);
        vm.expectRevert();
        pool.repayWithAuthorization(agent, 2.02e6, Float.Authorization(owner, 0, deadline, salt, v, r, s));
    }

    // ------------------------------------------------------------------ limits

    function test_limit_isMinOfApprovalCeilingAndCollateral() public {
        _open(0.2e6, 5e6); // collateral x5 = 1
        _approve(10e6);
        assertEq(pool.creditLimit(agent), 1e6, "collateral binds");

        vm.prank(owner);
        pool.addCollateral(agent, 4e6);
        assertEq(pool.creditLimit(agent), BASE, "ceiling binds");

        _approve(1.5e6);
        assertEq(pool.creditLimit(agent), 1.5e6, "approval binds");
    }

    function test_draw_revertsOverLimit() public {
        _ready();
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(Float.OverLimit.selector, 3e6, BASE));
        pool.draw(merchant, 3e6, bytes32(0));
    }

    function test_draw_revertsOverLimitAcrossDraws() public {
        _ready();
        _draw(1.5e6);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(Float.OverLimit.selector, 2.5e6, BASE));
        pool.draw(merchant, 1e6, bytes32(0));
    }

    function test_draw_revertsOverPerDrawCap() public {
        _open(4e6, 1e6);
        _approve(10e6);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(Float.OverPerDrawCap.selector, 1.5e6, 1e6));
        pool.draw(merchant, 1.5e6, bytes32(0));
    }

    function test_draw_revertsForUnlistedMerchant() public {
        _ready();
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(Float.MerchantNotAllowed.selector, otherMerchant));
        pool.draw(otherMerchant, 1e6, bytes32(0));

        vm.prank(owner);
        pool.setMerchant(agent, otherMerchant, true);
        vm.prank(agent);
        pool.draw(otherMerchant, 1e6, bytes32(0));
        assertEq(token.balanceOf(otherMerchant), 1e6);
    }

    function test_draw_onlyAgentKey() public {
        _ready();
        // The owner has no line of their own, so the owner can't draw the agent's credit.
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(Float.LineNotActive.selector, Float.Status.None));
        pool.draw(merchant, 1e6, bytes32(0));
    }

    function test_draw_revertsWithoutApproval() public {
        _open(4e6, 5e6);
        vm.prank(agent);
        vm.expectRevert(Float.ApprovalExpired.selector);
        pool.draw(merchant, 1e6, bytes32(0));
    }

    function test_draw_revertsAfterApprovalExpires() public {
        _open(4e6, 5e6);
        uint64 until = uint64(block.timestamp + 1 hours);
        pool.applyApproval(agent, 10e6, FEE, TERM, until, _sigApproval(10e6, FEE, TERM, until, 0, underwriterKey));
        vm.warp(until + 1);
        vm.prank(agent);
        vm.expectRevert(Float.ApprovalExpired.selector);
        pool.draw(merchant, 1e6, bytes32(0));
    }

    function test_draw_revertsAfterLineExpires() public {
        _ready();
        vm.warp(block.timestamp + 30 days);
        vm.prank(agent);
        vm.expectRevert(Float.LineExpired.selector);
        pool.draw(merchant, 1e6, bytes32(0));
    }

    function test_draw_revertsWithoutLiquidity() public {
        _ready();
        vm.prank(lender);
        pool.withdraw(99.5e6, lender, lender);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(Float.InsufficientLiquidity.selector, 1e6, 0.5e6));
        pool.draw(merchant, 1e6, bytes32(0));
    }

    // ------------------------------------------------------------------ approvals

    function test_approval_cannotBeReplayed() public {
        _open(4e6, 5e6);
        uint64 until = uint64(block.timestamp + 30 days);
        bytes memory big = _sigApproval(10e6, FEE, TERM, until, 0, underwriterKey);
        pool.applyApproval(agent, 10e6, FEE, TERM, until, big);
        _approve(1e6); // underwriter lowers the limit
        vm.expectRevert(Float.BadSignature.selector);
        pool.applyApproval(agent, 10e6, FEE, TERM, until, big);
        assertEq(pool.lineOf(agent).approvedLimit, 1e6);
    }

    function test_approval_rejectsWrongSigner() public {
        _open(4e6, 5e6);
        uint64 until = uint64(block.timestamp + 30 days);
        bytes memory sig = _sigApproval(10e6, FEE, TERM, until, 0, ownerKey);
        vm.expectRevert(Float.BadSignature.selector);
        pool.applyApproval(agent, 10e6, FEE, TERM, until, sig);
    }

    function test_approval_rejectsBadTerms() public {
        _open(4e6, 5e6);
        uint64 until = uint64(block.timestamp + 30 days);
        uint16 tooHigh = pool.MAX_FEE_BPS() + 1;
        bytes memory sig = _sigApproval(10e6, tooHigh, TERM, until, 0, underwriterKey);
        vm.expectRevert(Float.BadTerms.selector);
        pool.applyApproval(agent, 10e6, tooHigh, TERM, until, sig);
    }

    function test_approval_cantExceedOnChainCeiling() public {
        // Even a compromised underwriter signing a huge limit can't lend past what the agent earned.
        _open(40e6, 50e6);
        _approve(1_000_000e6);
        assertEq(pool.creditLimit(agent), BASE);
    }

    // ------------------------------------------------------------------ owner controls

    function test_freeze_blocksDraws_repayStillWorks() public {
        _ready();
        _draw(1e6);
        vm.prank(owner);
        pool.freeze(agent);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(Float.LineNotActive.selector, Float.Status.Frozen));
        pool.draw(merchant, 0.5e6, bytes32(0));

        vm.prank(owner);
        pool.repay(agent, 1.01e6);
        vm.prank(owner);
        pool.unfreeze(agent);
        _draw(0.5e6);
    }

    function test_ownerOnly_controls() public {
        _ready();
        vm.startPrank(stranger);
        vm.expectRevert(Float.NotLineOwner.selector);
        pool.freeze(agent);
        vm.expectRevert(Float.NotLineOwner.selector);
        pool.setMerchant(agent, stranger, true);
        vm.expectRevert(Float.NotLineOwner.selector);
        pool.withdrawCollateral(agent, 1e6);
        vm.expectRevert(Float.NotLineOwner.selector);
        pool.closeLine(agent);
        vm.stopPrank();
        // The agent key has draw rights only.
        vm.prank(agent);
        vm.expectRevert(Float.NotLineOwner.selector);
        pool.withdrawCollateral(agent, 1e6);
    }

    function test_open_rejectsAgentEqualsOwner() public {
        vm.prank(owner);
        vm.expectRevert(Float.AgentIsOwner.selector);
        pool.openLine(owner, 1e6, 1e6, uint64(block.timestamp + 1 days), new address[](0));
    }

    function test_open_rejectsSecondOpen() public {
        _ready();
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(Float.LineNotOpenable.selector, Float.Status.Active));
        pool.openLine(agent, 1e6, 1e6, uint64(block.timestamp + 1 days), new address[](0));
    }

    function test_withdrawCollateral_mustStillCoverDebt() public {
        _ready();
        _draw(2e6); // owed 2.02 -> needs >= 0.404 collateral at 5x
        vm.startPrank(owner);
        vm.expectRevert(Float.UndercollateralizedAfter.selector);
        pool.withdrawCollateral(agent, 3.7e6);
        pool.withdrawCollateral(agent, 3.5e6);
        vm.stopPrank();
        assertEq(pool.lineOf(agent).collateral, 0.5e6);
    }

    function test_closeLine_returnsCollateral_onlyWithoutDebt() public {
        _ready();
        _draw(1e6);
        vm.prank(owner);
        vm.expectRevert(Float.HasDebt.selector);
        pool.closeLine(agent);

        vm.startPrank(owner);
        pool.repay(agent, 1.01e6);
        uint256 before = token.balanceOf(owner);
        pool.closeLine(agent);
        vm.stopPrank();
        assertEq(token.balanceOf(owner) - before, 4e6);
        assertEq(pool.totalCollateral(), 0);
        assertEq(uint8(pool.lineOf(agent).status), uint8(Float.Status.Closed));
        assertEq(pool.recordOf(agent).cyclesOnTime, 1, "history survives closing");
    }

    // ------------------------------------------------------------------ overdue and default

    function test_overdue_blocksDraws_lateRepayCutsCeiling() public {
        _ready();
        _draw(2e6);
        vm.warp(block.timestamp + TERM + 1);
        vm.prank(agent);
        vm.expectRevert();
        pool.draw(merchant, 0.1e6, bytes32(0));

        vm.prank(owner);
        pool.repay(agent, 2.02e6);
        Float.Record memory r = pool.recordOf(agent);
        assertEq(r.cyclesLate, 1);
        assertEq(r.cyclesOnTime, 0);
        assertEq(pool.ceilingOf(agent), BASE / 2, "late cycle halves the ceiling");
    }

    function test_markDefault_tooEarly() public {
        _ready();
        _draw(2e6);
        vm.warp(block.timestamp + TERM + GRACE);
        vm.expectRevert(Float.NotDefaultable.selector);
        pool.markDefault(agent);
    }

    function test_markDefault_seizesCollateral_refundsExcess_closesForGood() public {
        _ready(); // collateral 4
        _draw(2e6); // owed 2.02
        vm.warp(block.timestamp + TERM + GRACE + 1);

        uint256 ownerBefore = token.balanceOf(owner);
        vm.prank(stranger);
        pool.markDefault(agent);

        assertEq(token.balanceOf(owner) - ownerBefore, 4e6 - 2.02e6, "excess collateral returned");
        assertEq(pool.totalOutstanding(), 0);
        assertEq(pool.totalCollateral(), 0);
        assertEq(pool.totalAssets(), 100.02e6, "collateral covered principal and fee");
        assertEq(pool.ceilingOf(agent), 0);
        assertEq(uint8(pool.lineOf(agent).status), uint8(Float.Status.Defaulted));

        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(Float.LineNotOpenable.selector, Float.Status.Defaulted));
        pool.openLine(agent, 1e6, 1e6, uint64(block.timestamp + 1 days), new address[](0));
    }

    function test_markDefault_lendersAbsorbShortfall() public {
        _open(0.4e6, 5e6); // limit 2 via leverage
        _approve(10e6);
        _draw(2e6);
        vm.warp(block.timestamp + TERM + GRACE + 1);
        pool.markDefault(agent);
        // Pool lost 2 principal, gained 0.4 collateral.
        assertEq(pool.totalAssets(), 100e6 - 2e6 + 0.4e6);
    }

    // ------------------------------------------------------------------ lenders

    function test_lenders_canOnlyWithdrawIdleCash() public {
        _ready();
        _draw(2e6);
        assertEq(pool.idleLiquidity(), 98e6);
        assertEq(pool.maxWithdraw(lender), 98e6);
        vm.prank(lender);
        vm.expectRevert();
        pool.withdraw(99e6, lender, lender);
        vm.prank(lender);
        pool.withdraw(98e6, lender, lender);
        assertEq(token.balanceOf(address(pool)), 4e6, "only collateral left");
    }

    function test_ceiling_isCapped() public view {
        assertLe(pool.ceilingOf(agent), MAX_CEILING);
    }
}
