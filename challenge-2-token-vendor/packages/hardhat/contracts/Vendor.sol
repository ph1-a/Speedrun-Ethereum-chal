pragma solidity 0.8.20; //Do not change the solidity version as it negatively impacts submission grading
// SPDX-License-Identifier: MIT

import "@openzeppelin/contracts/access/Ownable.sol";
import "./YourToken.sol";

contract Vendor is Ownable {
    /////////////////
    /// Errors //////
    /////////////////

    error InvalidEthAmount();
    error InvalidTokenAmount();
    error InsufficientVendorTokenBalance(uint256 available, uint256 required);
    error InsufficientVendorEthBalance(uint256 available, uint256 required);
    error EthTransferFailed(address to, uint256 amount);

    //////////////////////
    /// State Variables //
    //////////////////////

    YourToken public immutable yourToken;

    /// @notice Fixed price: 100 tokens for 1 ETH.
    uint256 public constant tokensPerEth = 100;

    ////////////////
    /// Events /////
    ////////////////

    event BuyTokens(address indexed buyer, uint256 amountOfETH, uint256 amountOfTokens);
    event SellTokens(address indexed seller, uint256 amountOfTokens, uint256 amountOfETH);

    ///////////////////
    /// Constructor ///
    ///////////////////

    constructor(address tokenAddress) Ownable(msg.sender) {
        yourToken = YourToken(tokenAddress);
    }

    ///////////////////
    /// Functions /////
    ///////////////////

    /// @notice Buy tokens with the ETH sent along with the call.
    function buyTokens() external payable {
        if (msg.value == 0) revert InvalidEthAmount();

        // ETH and the token both use 18 decimals, so no extra scaling is needed.
        uint256 tokensOut = msg.value * tokensPerEth;
        uint256 stock = yourToken.balanceOf(address(this));
        if (stock < tokensOut) revert InsufficientVendorTokenBalance(stock, tokensOut);

        // OpenZeppelin's ERC20 reverts on failure, so the return value needs no check.
        yourToken.transfer(msg.sender, tokensOut);
        emit BuyTokens(msg.sender, msg.value, tokensOut);
    }

    /// @notice Send all ETH held by the vendor to the owner.
    function withdraw() public onlyOwner {
        _sendEth(owner(), address(this).balance);
    }

    /// @notice Sell tokens back to the vendor. The caller must approve() this contract first.
    function sellTokens(uint256 amount) public {
        if (amount == 0) revert InvalidTokenAmount();

        uint256 ethOut = amount / tokensPerEth;
        uint256 ethAvailable = address(this).balance;
        if (ethAvailable < ethOut) revert InsufficientVendorEthBalance(ethAvailable, ethOut);

        // Take the tokens before paying out.
        yourToken.transferFrom(msg.sender, address(this), amount);
        _sendEth(msg.sender, ethOut);

        emit SellTokens(msg.sender, amount, ethOut);
    }

    function _sendEth(address to, uint256 amount) private {
        (bool success, ) = to.call{ value: amount }("");
        if (!success) revert EthTransferFailed(to, amount);
    }
}
