// SPDX-License-Identifier: MIT
pragma solidity 0.8.20;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "./DEXPlus.sol";

/// @notice Test helper: tries to call DEXPlus again while it is receiving ETH from a swap.
contract ReentrantTrader {
    DEXPlus private immutable dex;

    constructor(DEXPlus dex_) {
        dex = dex_;
    }

    function attack(uint256 amount) external {
        dex.token().approve(address(dex), type(uint256).max);
        dex.tokenToEth(amount / 2, 0, block.timestamp);
    }

    receive() external payable {
        dex.tokenToEth(dex.token().balanceOf(address(this)), 0, block.timestamp);
    }
}
