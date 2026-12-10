// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Float} from "../src/Float.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";

/// @notice Deploys the Float pool.
///   - Aevum testnet and `make fork`: uses the real tUSD8.
///   - `make anvil` (31337) only: deploys MockUSD8 first.
///   Env:
///     UNDERWRITER  address whose EIP-712 approvals the pool accepts (required). Its key goes in the
///                  web app's UNDERWRITER_PRIVATE_KEY. Use a fresh test key, not your deployer.
///     BASE_CEILING credit for an agent with no history, in base units (default 2 tUSD8)
///     GROWTH_BPS   ceiling growth as a share of principal repaid on time (default 5000 = 50%)
///     MAX_CEILING  hard cap per agent (default 1000 tUSD8)
///     LEVERAGE     limit <= collateral x this (default 5)
///     GRACE        seconds after the due date before default (default 600, short for demos)
contract DeployFloat is Script {
    address constant AEVUM_TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;
    uint256 constant ANVIL_CHAIN = 31337;

    function run() external returns (Float pool, address token) {
        address underwriter = vm.envAddress("UNDERWRITER");
        uint128 base = uint128(vm.envOr("BASE_CEILING", uint256(2e6)));
        uint16 growth = uint16(vm.envOr("GROWTH_BPS", uint256(5_000)));
        uint128 maxCeiling = uint128(vm.envOr("MAX_CEILING", uint256(1_000e6)));
        uint8 leverage = uint8(vm.envOr("LEVERAGE", uint256(5)));
        uint32 grace = uint32(vm.envOr("GRACE", uint256(600)));

        vm.startBroadcast();
        (, address deployer,) = vm.readCallers();
        if (AEVUM_TUSD8.code.length > 0) {
            token = AEVUM_TUSD8;
        } else {
            require(block.chainid == ANVIL_CHAIN, "tUSD8 not found on this chain. Check the RPC (Aevum testnet is 44005).");
            MockUSD8 mock = new MockUSD8();
            mock.mint(deployer, 1_000e6);
            token = address(mock);
        }
        pool = new Float(IERC20(token), underwriter, base, growth, maxCeiling, leverage, grace);
        vm.stopBroadcast();

        console.log("chainId     ", block.chainid);
        console.log("token       ", token);
        console.log("underwriter ", underwriter);
        console.log("Float       ", address(pool));
        console.log("deployBlock ", block.number);
    }
}
