// SPDX-License-Identifier: MIT
pragma solidity 0.8.20;

import "../DEX.sol";

/// @notice FOR TESTS ONLY, never deploy. Same as DEX, except that withdraw() pays before it updates the shares.
contract VulnerableDEX is DEX {
    constructor(address tokenAddr) DEX(tokenAddr) {}

    function withdrawUnsafe(uint256 amount) external returns (uint256 ethAmount, uint256 tokenAmount) {
        uint256 shares = liquidity[msg.sender];
        if (shares < amount) revert InsufficientLiquidity(shares, amount);
        ethAmount = (amount * address(this).balance) / totalLiquidity;
        tokenAmount = (amount * token.balanceOf(address(this))) / totalLiquidity;

        (bool success, ) = msg.sender.call{ value: ethAmount }(""); // too early
        if (!success) revert EthTransferFailed(msg.sender, ethAmount);
        if (!token.transfer(msg.sender, tokenAmount)) revert TokenTransferFailed();

        liquidity[msg.sender] = shares - amount; // too late
        totalLiquidity -= amount;
    }
}
