// SPDX-License-Identifier: MIT
pragma solidity 0.8.20; //Do not change the solidity version as it negatively impacts submission grading

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @notice Minimal constant-product (x * y = k) exchange between ETH and one ERC20 token.
contract DEX {
    /////////////////
    /// Errors //////
    /////////////////

    error DexAlreadyInitialized();
    error TokenTransferFailed();
    error InvalidEthAmount();
    error InvalidTokenAmount();
    error InsufficientTokenBalance(uint256 available, uint256 required);
    error InsufficientTokenAllowance(uint256 available, uint256 required);
    error InsufficientLiquidity(uint256 available, uint256 required);
    error EthTransferFailed(address to, uint256 amount);

    //////////////////////
    /// State Variables //
    //////////////////////

    IERC20 public immutable token;

    /// @notice Sum of all liquidity shares.
    uint256 public totalLiquidity;

    /// @notice Liquidity shares held by each provider.
    mapping(address => uint256) public liquidity;

    ////////////////
    /// Events /////
    ////////////////

    event EthToTokenSwap(address swapper, uint256 tokenOutput, uint256 ethInput);
    event TokenToEthSwap(address swapper, uint256 tokensInput, uint256 ethOutput);
    event LiquidityProvided(address liquidityProvider, uint256 liquidityMinted, uint256 ethInput, uint256 tokensInput);
    event LiquidityRemoved(
        address liquidityRemover,
        uint256 liquidityWithdrawn,
        uint256 tokensOutput,
        uint256 ethOutput
    );

    ///////////////////
    /// Constructor ///
    ///////////////////

    constructor(address tokenAddr) {
        token = IERC20(tokenAddr);
    }

    ///////////////////
    /// Functions /////
    ///////////////////

    /// @notice Seed the empty pool. The first provider sets the starting price and owns all shares.
    function init(uint256 tokens) public payable returns (uint256 initialLiquidity) {
        if (totalLiquidity != 0) revert DexAlreadyInitialized();

        // The balance already includes msg.value here.
        initialLiquidity = address(this).balance;
        totalLiquidity = initialLiquidity;
        liquidity[msg.sender] = initialLiquidity;

        if (!token.transferFrom(msg.sender, address(this), tokens)) revert TokenTransferFailed();
    }

    /// @notice Output for a given input after the 0.3% fee.
    /// @dev From (x + dx) * (y - dy) = x * y with dx = 0.997 * xInput. Scaled by 1000 to stay in integers.
    function price(uint256 xInput, uint256 xReserves, uint256 yReserves) public pure returns (uint256 yOutput) {
        uint256 xInputWithFee = xInput * 997;
        yOutput = (xInputWithFee * yReserves) / (xReserves * 1000 + xInputWithFee);
    }

    function getLiquidity(address lp) public view returns (uint256 lpLiquidity) {
        return liquidity[lp];
    }

    /// @notice Swap the ETH sent with the call for tokens.
    function ethToToken() public payable returns (uint256 tokenOutput) {
        if (msg.value == 0) revert InvalidEthAmount();

        // The price must use the reserves as they were before this swap.
        uint256 ethReserve = address(this).balance - msg.value;
        tokenOutput = price(msg.value, ethReserve, token.balanceOf(address(this)));

        if (!token.transfer(msg.sender, tokenOutput)) revert TokenTransferFailed();
        emit EthToTokenSwap(msg.sender, tokenOutput, msg.value);
    }

    /// @notice Swap tokens for ETH. The caller must approve() this contract first.
    function tokenToEth(uint256 tokenInput) public returns (uint256 ethOutput) {
        if (tokenInput == 0) revert InvalidTokenAmount();
        _requireTokens(msg.sender, tokenInput);

        ethOutput = price(tokenInput, token.balanceOf(address(this)), address(this).balance);

        // Take the tokens before paying out.
        if (!token.transferFrom(msg.sender, address(this), tokenInput)) revert TokenTransferFailed();
        _sendEth(msg.sender, ethOutput);
        emit TokenToEthSwap(msg.sender, tokenInput, ethOutput);
    }

    /// @notice Add liquidity: send ETH, and the matching amount of tokens is pulled from the caller.
    function deposit() public payable returns (uint256 tokensDeposited) {
        if (msg.value == 0) revert InvalidEthAmount();

        uint256 ethReserve = address(this).balance - msg.value;
        uint256 tokenReserve = token.balanceOf(address(this));

        // +1 wei rounds in the pool's favour, because integer division rounds down.
        tokensDeposited = (msg.value * tokenReserve) / ethReserve + 1;
        _requireTokens(msg.sender, tokensDeposited);

        uint256 liquidityMinted = (msg.value * totalLiquidity) / ethReserve;
        liquidity[msg.sender] += liquidityMinted;
        totalLiquidity += liquidityMinted;

        if (!token.transferFrom(msg.sender, address(this), tokensDeposited)) revert TokenTransferFailed();
        emit LiquidityProvided(msg.sender, liquidityMinted, msg.value, tokensDeposited);
    }

    /// @notice Burn shares and receive the same fraction of both reserves.
    function withdraw(uint256 amount) public returns (uint256 ethAmount, uint256 tokenAmount) {
        uint256 shares = liquidity[msg.sender];
        if (shares < amount) revert InsufficientLiquidity(shares, amount);

        ethAmount = (amount * address(this).balance) / totalLiquidity;
        tokenAmount = (amount * token.balanceOf(address(this))) / totalLiquidity;

        liquidity[msg.sender] = shares - amount;
        totalLiquidity -= amount;

        // Tokens go first: the ETH call hands control to the receiver, so it must be the last step.
        if (!token.transfer(msg.sender, tokenAmount)) revert TokenTransferFailed();
        _sendEth(msg.sender, ethAmount);
        emit LiquidityRemoved(msg.sender, amount, tokenAmount, ethAmount);
    }

    //////////////////////////
    /// Internal Functions ///
    //////////////////////////

    function _requireTokens(address from, uint256 amount) private view {
        uint256 balance = token.balanceOf(from);
        if (balance < amount) revert InsufficientTokenBalance(balance, amount);
        uint256 allowed = token.allowance(from, address(this));
        if (allowed < amount) revert InsufficientTokenAllowance(allowed, amount);
    }

    function _sendEth(address to, uint256 amount) private {
        (bool success, ) = to.call{ value: amount }("");
        if (!success) revert EthTransferFailed(to, amount);
    }
}
