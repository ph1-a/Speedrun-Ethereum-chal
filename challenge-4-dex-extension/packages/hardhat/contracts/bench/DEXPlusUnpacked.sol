// SPDX-License-Identifier: MIT
pragma solidity 0.8.20;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/math/Math.sol";

/// @notice BENCHMARK ONLY. First version of DEXPlus, with every value in its own storage slot.
contract DEXPlusUnpacked is ReentrancyGuard {
    using SafeERC20 for IERC20;

    error AlreadyInitialized();
    error NotInitialized();
    error Expired(uint256 deadline, uint256 currentTime);
    error ZeroAmount();
    error SlippageExceeded(uint256 actual, uint256 limit);
    error InitialLiquidityTooLow();
    error InsufficientLiquidity(uint256 available, uint256 required);
    error EthTransferFailed();

    /// @notice Shares locked forever at init(). They belong to nobody.
    uint256 public constant MINIMUM_LIQUIDITY = 1000;

    IERC20 public immutable token;

    uint256 public ethReserve;
    uint256 public tokenReserve;
    uint256 public totalLiquidity;
    mapping(address => uint256) public liquidity;

    event Swap(address indexed trader, bool indexed ethIn, uint256 amountIn, uint256 amountOut);
    event LiquidityAdded(address indexed provider, uint256 shares, uint256 ethAmount, uint256 tokenAmount);
    event LiquidityRemoved(address indexed provider, uint256 shares, uint256 ethAmount, uint256 tokenAmount);

    modifier beforeDeadline(uint256 deadline) {
        if (block.timestamp > deadline) revert Expired(deadline, block.timestamp);
        _;
    }

    constructor(address tokenAddr) {
        token = IERC20(tokenAddr);
    }

    ///////////////////
    /// Liquidity /////
    ///////////////////

    /// @notice Create the pool. Shares = sqrt(eth * tokens), so they do not depend on the starting price.
    function init(uint256 tokenAmount) external payable nonReentrant returns (uint256 shares) {
        if (totalLiquidity != 0) revert AlreadyInitialized();

        uint256 total = Math.sqrt(msg.value * tokenAmount);
        if (total <= MINIMUM_LIQUIDITY) revert InitialLiquidityTooLow();
        shares = total - MINIMUM_LIQUIDITY;

        totalLiquidity = total;
        liquidity[msg.sender] = shares;
        ethReserve = msg.value;
        tokenReserve = tokenAmount;

        token.safeTransferFrom(msg.sender, address(this), tokenAmount);
        emit LiquidityAdded(msg.sender, shares, msg.value, tokenAmount);
    }

    /// @notice Add ETH plus the matching tokens. Reverts if it needs more than maxTokens or gives less than minShares.
    function addLiquidity(
        uint256 maxTokens,
        uint256 minShares,
        uint256 deadline
    ) external payable nonReentrant beforeDeadline(deadline) returns (uint256 shares, uint256 tokenAmount) {
        if (msg.value == 0) revert ZeroAmount();
        if (totalLiquidity == 0) revert NotInitialized();

        tokenAmount = (msg.value * tokenReserve) / ethReserve + 1; // rounds in the pool's favour
        shares = (msg.value * totalLiquidity) / ethReserve;
        if (tokenAmount > maxTokens) revert SlippageExceeded(tokenAmount, maxTokens);
        if (shares == 0) revert ZeroAmount();
        if (shares < minShares) revert SlippageExceeded(shares, minShares);

        liquidity[msg.sender] += shares;
        totalLiquidity += shares;
        ethReserve += msg.value;
        tokenReserve += tokenAmount;

        token.safeTransferFrom(msg.sender, address(this), tokenAmount);
        emit LiquidityAdded(msg.sender, shares, msg.value, tokenAmount);
    }

    /// @notice Burn shares for the same fraction of both reserves.
    function removeLiquidity(
        uint256 shares,
        uint256 minEth,
        uint256 minTokens,
        uint256 deadline
    ) external nonReentrant beforeDeadline(deadline) returns (uint256 ethAmount, uint256 tokenAmount) {
        if (shares == 0) revert ZeroAmount();
        uint256 owned = liquidity[msg.sender];
        if (owned < shares) revert InsufficientLiquidity(owned, shares);

        ethAmount = (shares * ethReserve) / totalLiquidity;
        tokenAmount = (shares * tokenReserve) / totalLiquidity;
        if (ethAmount < minEth) revert SlippageExceeded(ethAmount, minEth);
        if (tokenAmount < minTokens) revert SlippageExceeded(tokenAmount, minTokens);

        liquidity[msg.sender] = owned - shares;
        totalLiquidity -= shares;
        ethReserve -= ethAmount;
        tokenReserve -= tokenAmount;

        token.safeTransfer(msg.sender, tokenAmount);
        _sendEth(msg.sender, ethAmount);
        emit LiquidityRemoved(msg.sender, shares, ethAmount, tokenAmount);
    }

    ///////////////////
    /// Swaps /////////
    ///////////////////

    /// @notice Swap the attached ETH for at least minTokens tokens.
    function ethToToken(
        uint256 minTokens,
        uint256 deadline
    ) external payable nonReentrant beforeDeadline(deadline) returns (uint256 tokenOutput) {
        (tokenOutput, ) = quote(true, msg.value);
        if (tokenOutput < minTokens) revert SlippageExceeded(tokenOutput, minTokens);

        ethReserve += msg.value;
        tokenReserve -= tokenOutput;

        token.safeTransfer(msg.sender, tokenOutput);
        emit Swap(msg.sender, true, msg.value, tokenOutput);
    }

    /// @notice Swap tokens for at least minEth ETH. The caller must approve() this contract first.
    function tokenToEth(
        uint256 tokenInput,
        uint256 minEth,
        uint256 deadline
    ) external nonReentrant beforeDeadline(deadline) returns (uint256 ethOutput) {
        (ethOutput, ) = quote(false, tokenInput);
        if (ethOutput < minEth) revert SlippageExceeded(ethOutput, minEth);

        tokenReserve += tokenInput;
        ethReserve -= ethOutput;

        token.safeTransferFrom(msg.sender, address(this), tokenInput);
        _sendEth(msg.sender, ethOutput);
        emit Swap(msg.sender, false, tokenInput, ethOutput);
    }

    /// @notice What a swap would pay now, and its price impact in basis points (100 = 1%, fee not included).
    function quote(bool ethIn, uint256 amountIn) public view returns (uint256 amountOut, uint256 priceImpactBps) {
        if (amountIn == 0) revert ZeroAmount();
        if (totalLiquidity == 0) revert NotInitialized();

        (uint256 x, uint256 y) = ethIn ? (ethReserve, tokenReserve) : (tokenReserve, ethReserve);
        uint256 inWithFee = amountIn * 997;
        amountOut = (inWithFee * y) / (x * 1000 + inWithFee);
        priceImpactBps = (inWithFee * 10_000) / (x * 1000 + inWithFee);
    }

    function _sendEth(address to, uint256 amount) private {
        (bool success, ) = to.call{ value: amount }("");
        if (!success) revert EthTransferFailed();
    }
}
