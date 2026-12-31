import { network } from "hardhat";
import { expect } from "chai";
import type { Balloons, DEX, DEXPlus } from "../types/ethers-contracts/index.js";

describe("DEXPlus: extension of challenge 4", function () {
  let ethers: Awaited<ReturnType<typeof network.create>>["ethers"];
  const FOREVER = 2n ** 64n;
  const e = (n: string) => ethers.parseEther(n);

  before(async function () {
    ({ ethers } = await network.create());
  });

  /** Both exchanges with the same 100 ETH / 100 BAL pool, and three funded users. */
  async function fixture(seed = "100") {
    const [owner, alice, bob, mallory] = await ethers.getSigners();
    const bal = (await ethers.deployContract("Balloons")) as unknown as Balloons;
    const dex = (await ethers.deployContract("DEX", [await bal.getAddress()])) as unknown as DEX;
    const plus = (await ethers.deployContract("DEXPlus", [await bal.getAddress()])) as unknown as DEXPlus;
    for (const user of [alice, bob, mallory]) await bal.transfer(user.address, e("100"));
    for (const user of [owner, alice, bob, mallory]) {
      await bal.connect(user).approve(await dex.getAddress(), ethers.MaxUint256);
      await bal.connect(user).approve(await plus.getAddress(), ethers.MaxUint256);
    }
    if (seed !== "0") {
      await dex.init(e(seed), { value: e(seed) });
      await plus.init(e(seed), { value: e(seed) });
    }
    return { owner, alice, bob, mallory, bal, dex, plus };
  }

  describe("Same pricing as the original", function () {
    it("pays exactly the same as DEX for the same swaps", async function () {
      const { alice, dex, plus } = await fixture();
      for (const amount of [e("0.001"), e("1"), e("37")]) {
        const [out] = await plus.quote(true, amount);
        expect(out).to.equal(await dex.price(amount, e("100"), e("100")));
      }
      const before = await plus.quote(true, e("3"));
      await expect(plus.connect(alice).ethToToken(0, FOREVER, { value: e("3") }))
        .to.emit(plus, "Swap")
        .withArgs(alice.address, true, e("3"), before[0]);
    });

    it("never lets k decrease over a series of swaps and liquidity changes", async function () {
      const { alice, bob, plus } = await fixture();
      const k = async () => (await plus.ethReserve()) * (await plus.tokenReserve());
      let last = await k();
      for (let i = 1; i <= 5; i++) {
        await plus.connect(alice).ethToToken(0, FOREVER, { value: e(String(i)) });
        expect(await k()).to.be.greaterThan(last);
        last = await k();
        await plus.connect(bob).tokenToEth(e(String(i)), 0, FOREVER);
        expect(await k()).to.be.greaterThan(last);
        last = await k();
      }
    });

    it("keeps its stored reserves equal to its real balances", async function () {
      const { alice, bal, plus } = await fixture();
      const address = await plus.getAddress();
      await plus.connect(alice).ethToToken(0, FOREVER, { value: e("2") });
      await plus.connect(alice).tokenToEth(e("1"), 0, FOREVER);
      await plus.connect(alice).addLiquidity(ethers.MaxUint256, 0, FOREVER, { value: e("4") });
      await plus.connect(alice).removeLiquidity(e("2"), 0, 0, FOREVER);
      expect(await plus.ethReserve()).to.equal(await ethers.provider.getBalance(address));
      expect(await plus.tokenReserve()).to.equal(await bal.balanceOf(address));
    });
  });

  describe("Slippage limit and deadline", function () {
    it("rejects a swap that pays less than the minimum", async function () {
      const { alice, bob, plus } = await fixture();
      const [quoted] = await plus.quote(true, e("5"));
      await plus.connect(bob).ethToToken(0, FOREVER, { value: e("10") }); // moves the price first
      await expect(plus.connect(alice).ethToToken(quoted, FOREVER, { value: e("5") })).to.be.revertedWithCustomError(
        plus,
        "SlippageExceeded",
      );
      await expect(plus.connect(alice).tokenToEth(e("5"), e("50"), FOREVER)).to.be.revertedWithCustomError(
        plus,
        "SlippageExceeded",
      );
    });

    it("rejects a transaction that arrives after its deadline", async function () {
      const { alice, plus } = await fixture();
      const now = (await ethers.provider.getBlock("latest"))!.timestamp;
      await expect(plus.connect(alice).ethToToken(0, now - 1, { value: e("1") })).to.be.revertedWithCustomError(
        plus,
        "Expired",
      );
    });

    it("limits liquidity deposits and withdrawals too", async function () {
      const { owner, alice, plus } = await fixture();
      await expect(
        plus.connect(alice).addLiquidity(e("0.5"), 0, FOREVER, { value: e("1") }),
      ).to.be.revertedWithCustomError(plus, "SlippageExceeded");
      await expect(
        plus.connect(alice).addLiquidity(e("2"), e("1.1"), FOREVER, { value: e("1") }),
      ).to.be.revertedWithCustomError(plus, "SlippageExceeded");
      await expect(plus.connect(owner).removeLiquidity(e("1"), e("1.1"), 0, FOREVER)).to.be.revertedWithCustomError(
        plus,
        "SlippageExceeded",
      );
    });

    it("reports the price impact", async function () {
      const { plus } = await fixture();
      // 0.997 * 10 / (100 + 0.997 * 10) = 9.066%
      expect((await plus.quote(true, e("10")))[1]).to.equal(906);
    });
  });

  describe("Attacks", function () {
    it("sandwich: works on DEX, is stopped by the slippage limit on DEXPlus", async function () {
      const { alice, mallory, bal, dex, plus } = await fixture();
      const fair = await dex.price(e("5"), e("100"), e("100"));

      // Original DEX: Mallory buys first, Alice gets a worse price, Mallory sells.
      const bought = await dex.connect(mallory).ethToToken.staticCall({ value: e("10") });
      await dex.connect(mallory).ethToToken({ value: e("10") });
      const got = await dex.connect(alice).ethToToken.staticCall({ value: e("5") });
      await dex.connect(alice).ethToToken({ value: e("5") });
      const back = await dex.connect(mallory).tokenToEth.staticCall(bought);
      expect(got).to.be.lessThan(fair);
      expect(back).to.be.greaterThan(e("10"));

      // DEXPlus: same attack, but Alice accepts at most 1% less than quoted.
      await plus.connect(mallory).ethToToken(0, FOREVER, { value: e("10") });
      const before = await bal.balanceOf(alice.address);
      await expect(
        plus.connect(alice).ethToToken((fair * 99n) / 100n, FOREVER, { value: e("5") }),
      ).to.be.revertedWithCustomError(plus, "SlippageExceeded");
      expect(await bal.balanceOf(alice.address)).to.equal(before);
      // With no victim, Mallory only pays the fee twice.
      expect(await plus.connect(mallory).tokenToEth.staticCall(bought, 0, FOREVER)).to.be.lessThan(e("10"));
    });

    it("share inflation: the first depositor can steal a deposit on DEX", async function () {
      const { alice, mallory, dex } = await fixture("0");
      await dex.connect(mallory).init(1000, { value: 1 }); // one single share exists
      await dex.connect(mallory).ethToToken({ value: e("1") }); // makes that share worth 1 ETH
      await dex.connect(alice).deposit({ value: e("1") });
      expect(await dex.getLiquidity(alice.address)).to.equal(0); // Alice's shares round down to zero
      const [ethOut] = await dex.connect(mallory).withdraw.staticCall(1);
      expect(ethOut).to.equal(e("2") + 1n); // Mallory takes both deposits
    });

    it("share inflation: fails on DEXPlus and costs the attacker almost everything", async function () {
      const { alice, mallory, plus } = await fixture("0");
      await expect(plus.connect(mallory).init(1000, { value: 1 })).to.be.revertedWithCustomError(
        plus,
        "InitialLiquidityTooLow",
      );
      await plus.connect(mallory).init(1001, { value: 1001 }); // the smallest pool allowed: 1 share of 1001
      await plus.connect(mallory).ethToToken(0, FOREVER, { value: e("1") });
      await plus.connect(alice).addLiquidity(ethers.MaxUint256, 1, FOREVER, { value: e("1") });
      const shares = await plus.liquidity(alice.address);
      const [aliceEth] = await plus.connect(alice).removeLiquidity.staticCall(shares, 0, 0, FOREVER);
      const [malloryEth] = await plus.connect(mallory).removeLiquidity.staticCall(1, 0, 0, FOREVER);
      expect(aliceEth).to.be.greaterThan(e("0.998"));
      expect(malloryEth).to.be.lessThan(e("0.002"));
    });

    it("donation: tokens sent directly move the price of DEX, not of DEXPlus", async function () {
      const { mallory, bal, dex, plus } = await fixture();
      const [quoted] = await plus.quote(true, e("1"));
      await bal.connect(mallory).transfer(await dex.getAddress(), e("50"));
      await bal.connect(mallory).transfer(await plus.getAddress(), e("50"));
      expect(await dex.ethToToken.staticCall({ value: e("1") })).to.be.greaterThan(quoted);
      expect((await plus.quote(true, e("1")))[0]).to.equal(quoted);
    });

    it("reentrancy: a contract cannot call back in while it is being paid", async function () {
      const { bal, plus } = await fixture();
      const attacker = await ethers.deployContract("ReentrantTrader", [await plus.getAddress()]);
      await bal.transfer(await attacker.getAddress(), e("2"));
      // The inner call reverts, so the ETH transfer fails and the whole swap is undone.
      await expect(attacker.attack(e("2"))).to.be.revertedWithCustomError(plus, "EthTransferFailed");
    });
  });

  describe("Transactions and blocks", function () {
    it("ordering: a higher priority fee puts the attacker's later transaction first", async function () {
      const { alice, mallory, plus } = await fixture();
      const { provider } = ethers;
      const fee = (tip: string) => ({
        maxFeePerGas: ethers.parseUnits("100", "gwei"),
        maxPriorityFeePerGas: ethers.parseUnits(tip, "gwei"),
        gasLimit: 200_000,
      });
      const [quoted] = await plus.quote(true, e("5"));
      await provider.send("evm_setAutomine", [false]);
      try {
        const victim = await plus
          .connect(alice)
          .ethToToken((quoted * 99n) / 100n, FOREVER, { value: e("5"), ...fee("1") });
        const front = await plus.connect(mallory).ethToToken(0, FOREVER, { value: e("10"), ...fee("5") });
        await provider.send("evm_mine", []);
        const victimReceipt = (await provider.getTransactionReceipt(victim.hash))!;
        const frontReceipt = (await provider.getTransactionReceipt(front.hash))!;
        expect(frontReceipt.blockNumber).to.equal(victimReceipt.blockNumber);
        expect(frontReceipt.index).to.be.lessThan(victimReceipt.index);
        expect(victimReceipt.status).to.equal(0); // the slippage limit cancelled the swap
      } finally {
        await provider.send("evm_setAutomine", [true]);
      }
    });

    it("reentrancy on withdraw: drains the vulnerable version, fails on DEX", async function () {
      const { owner, bal } = await fixture("0");
      for (const [kind, name] of [
        ["VulnerableDEX", "withdrawUnsafe"],
        ["DEX", "withdraw"],
      ]) {
        const pool = await ethers.deployContract(kind, [await bal.getAddress()]);
        const address = await pool.getAddress();
        await bal.connect(owner).approve(address, ethers.MaxUint256);
        await pool.init(e("90"), { value: e("90") });
        const attacker = await ethers.deployContract("WithdrawAttacker", [address, await bal.getAddress()]);
        await bal.transfer(await attacker.getAddress(), e("11"));
        await attacker.join(pool.interface.encodeFunctionData("deposit"), { value: e("10") });
        const shares = await pool.liquidity(await attacker.getAddress());
        const attack = attacker.attack(pool.interface.encodeFunctionData(name, [shares]), 9);
        if (kind === "DEX") {
          await expect(attack).to.be.revertedWithCustomError(pool, "EthTransferFailed");
          expect(await ethers.provider.getBalance(address)).to.equal(e("100"));
        } else {
          await attack;
          expect(await ethers.provider.getBalance(address)).to.be.lessThan(e("35")); // owned 10 of 100 ETH, took 65
        }
      }
    });
  });

  describe("Liquidity", function () {
    it("locks the minimum liquidity and cannot be created twice", async function () {
      const { owner, plus } = await fixture();
      expect(await plus.totalLiquidity()).to.equal(e("100"));
      expect(await plus.liquidity(owner.address)).to.equal(e("100") - 1000n);
      await expect(plus.init(1000000, { value: 1000000 })).to.be.revertedWithCustomError(plus, "AlreadyInitialized");
    });

    it("pays providers their share of the fees", async function () {
      const { alice, bob, plus } = await fixture();
      await plus.connect(alice).addLiquidity(ethers.MaxUint256, 0, FOREVER, { value: e("10") });
      const shares = await plus.liquidity(alice.address);
      const kPerShare = async () =>
        ((await plus.ethReserve()) * (await plus.tokenReserve())) / (await plus.totalLiquidity());
      const before = await kPerShare();
      for (let i = 0; i < 3; i++) {
        const got = await plus.connect(bob).ethToToken.staticCall(0, FOREVER, { value: e("10") });
        await plus.connect(bob).ethToToken(0, FOREVER, { value: e("10") });
        await plus.connect(bob).tokenToEth(got, 0, FOREVER);
      }
      expect(await kPerShare()).to.be.greaterThan(before);
      const [ethOut] = await plus.connect(alice).removeLiquidity.staticCall(shares, 0, 0, FOREVER);
      expect(ethOut).to.be.greaterThan(e("10"));
    });

    it("rejects zero amounts, an empty pool and withdrawing someone else's shares", async function () {
      const { alice, plus } = await fixture("0");
      await expect(plus.quote(true, 1)).to.be.revertedWithCustomError(plus, "NotInitialized");
      await expect(plus.connect(alice).addLiquidity(1, 0, FOREVER, { value: 1 })).to.be.revertedWithCustomError(
        plus,
        "NotInitialized",
      );
      await plus.init(e("1"), { value: e("1") });
      await expect(plus.connect(alice).ethToToken(0, FOREVER)).to.be.revertedWithCustomError(plus, "ZeroAmount");
      await expect(plus.connect(alice).removeLiquidity(1, 0, 0, FOREVER)).to.be.revertedWithCustomError(
        plus,
        "InsufficientLiquidity",
      );
    });
  });
});
