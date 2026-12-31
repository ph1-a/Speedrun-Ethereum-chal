// SPDX-License-Identifier: MIT
pragma solidity 0.8.20; // Do not change the solidity version as it negatively impacts submission grading

import "./FundingRecipient.sol";

contract CrowdFund {
    /////////////////
    /// Errors //////
    /////////////////

    error NotOpenToWithdraw();
    error WithdrawTransferFailed(address to, uint256 amount);
    error TooEarly(uint256 deadline, uint256 currentTimestamp);
    error AlreadyCompleted();

    //////////////////////
    /// State Variables //
    //////////////////////

    FundingRecipient public fundingRecipient;

    /// @notice How much each address has contributed and not yet withdrawn.
    mapping(address => uint256) public balances;

    /// @notice Set to true when the campaign misses its goal, so contributors can get refunds.
    bool public openToWithdraw;

    /// @notice 30 seconds on the local chain (quick to demo), 2 hours on a public network.
    uint256 public deadline = block.timestamp + (block.chainid == 31337 ? 30 seconds : 2 hours);

    uint256 public constant threshold = 1 ether;

    ////////////////
    /// Events /////
    ////////////////

    // Unnamed parameters on purpose: the frontend reads them by index.
    event Contribution(address, uint256);

    ///////////////////
    /// Modifiers /////
    ///////////////////

    /// @dev Once the recipient is funded, nothing may enter or leave this contract.
    /// Without this, ETH sent after a successful execute() would be trapped here.
    modifier notCompleted() {
        if (fundingRecipient.completed()) revert AlreadyCompleted();
        _;
    }

    ///////////////////
    /// Constructor ///
    ///////////////////

    constructor(address fundingRecipientAddress) {
        fundingRecipient = FundingRecipient(fundingRecipientAddress);
    }

    ///////////////////
    /// Functions /////
    ///////////////////

    /// @notice Add ETH to the pool.
    function contribute() public payable notCompleted {
        balances[msg.sender] += msg.value;
        emit Contribution(msg.sender, msg.value);
    }

    /// @notice Refund the caller's whole contribution after a failed campaign.
    function withdraw() public notCompleted {
        if (!openToWithdraw) revert NotOpenToWithdraw();

        // Clear the balance before sending ETH, so a re-entrant call finds nothing to take.
        uint256 amount = balances[msg.sender];
        balances[msg.sender] = 0;

        (bool success, ) = msg.sender.call{ value: amount }("");
        if (!success) revert WithdrawTransferFailed(msg.sender, amount);
    }

    /// @notice Close the campaign after the deadline. Anyone can call it.
    function execute() public notCompleted {
        if (block.timestamp <= deadline) revert TooEarly(deadline, block.timestamp);

        if (address(this).balance >= threshold) {
            fundingRecipient.complete{ value: address(this).balance }();
        } else {
            openToWithdraw = true;
        }
    }

    /// @notice Plain ETH transfers count as contributions.
    receive() external payable {
        contribute();
    }

    ////////////////////////
    /// View Functions /////
    ////////////////////////

    /// @notice Seconds until the deadline, or 0 once it has passed.
    function timeLeft() public view returns (uint256) {
        if (block.timestamp >= deadline) return 0;
        return deadline - block.timestamp;
    }
}
