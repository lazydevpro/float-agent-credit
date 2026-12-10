// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Float} from "../../src/Float.sol";
import {Signing} from "../Signing.sol";

interface ITUSD8f is IERC20 {
    function DOMAIN_SEPARATOR() external view returns (bytes32);
}

/// @notice The full Float flow against the REAL tUSD8 on a local fork of Aevum testnet.
///         Run with: make test-fork
contract FloatForkTest is Test {
    ITUSD8f constant TUSD8 = ITUSD8f(0x456569838f1d43009A91ebA4263147Afd7233483);

    Float pool;
    address underwriter;
    uint256 uwKey;
    address owner;
    uint256 ownerKey;
    address agent = makeAddr("agent");
    address merchant = makeAddr("merchant");
    address lender = makeAddr("lender");

    function setUp() public {
        (underwriter, uwKey) = makeAddrAndKey("underwriter");
        (owner, ownerKey) = makeAddrAndKey("owner");
    }

    function test_realTusd8_fullCycle_gaslessRepay() public {
        assertEq(block.chainid, 44005, "run with --fork-url aevum");
        pool = new Float(TUSD8, underwriter, 2e6, 5_000, 1_000e6, 5, 1 days);
        _fundAndOpen();
        _approve();

        vm.prank(agent);
        pool.draw(merchant, 2e6, keccak256("po-1"));
        assertEq(TUSD8.balanceOf(merchant), 2e6);

        _repayGasless(2.02e6);
        assertEq(pool.owedBy(agent), 0);
        assertEq(pool.recordOf(agent).cyclesOnTime, 1);
        assertEq(pool.totalAssets(), 20.02e6);
    }

    function _fundAndOpen() internal {
        deal(address(TUSD8), lender, 20e6);
        deal(address(TUSD8), owner, 10e6);
        vm.startPrank(lender);
        TUSD8.approve(address(pool), 20e6);
        pool.deposit(20e6, lender);
        vm.stopPrank();

        address[] memory m = new address[](1);
        m[0] = merchant;
        vm.startPrank(owner);
        TUSD8.approve(address(pool), 1e6);
        pool.openLine(agent, 1e6, 2e6, uint64(block.timestamp + 30 days), m);
        vm.stopPrank();
    }

    function _approve() internal {
        uint64 until = uint64(block.timestamp + 1 days);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(uwKey, pool.approvalDigest(agent, 5e6, 100, 7 days, until, 0));
        pool.applyApproval(agent, 5e6, 100, 7 days, until, abi.encodePacked(r, s, v));
    }

    function _repayGasless(uint256 amount) internal {
        Float.Authorization memory auth;
        auth.from = owner;
        auth.validBefore = block.timestamp + 1 hours;
        auth.salt = keccak256("repay");
        Signing.Auth memory a = Signing.Auth({
            from: owner,
            to: address(pool),
            value: amount,
            validAfter: 0,
            validBefore: auth.validBefore,
            nonce: pool.repayNonce(agent, auth.salt)
        });
        (auth.v, auth.r, auth.s) = Signing.signReceive(vm, ownerKey, TUSD8.DOMAIN_SEPARATOR(), a);
        vm.prank(makeAddr("relayer"));
        pool.repayWithAuthorization(agent, amount, auth);
    }
}
