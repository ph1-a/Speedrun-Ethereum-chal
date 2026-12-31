/**
 * Runs the experiments of the report on temporary in-memory chains and prints the results.
 *   yarn workspace @se-2/hardhat hardhat run scripts/simulateDex.ts --network hardhat
 * Set SIMULATE_JSON to a file path to save the numbers as well.
 */
import { writeFileSync } from "node:fs";
import { network } from "hardhat";
import type { Balloons, DEX, DEXPlus, DEXPlusUnpacked } from "../types/ethers-contracts/index.js";

type Connection = Awaited<ReturnType<typeof network.create>>;
type Row = Record<string, string | number | boolean>;

const FOREVER = 2n ** 64n;
const GWEI = 10n ** 9n;
const results: Record<string, unknown> = {};
const show = (key: string, title: string, rows: Row[]) => {
  console.log(`\n${title}`);
  console.table(rows);
  results[key] = rows;
};

/** A new chain with Balloons, the three exchanges, and one pool of `seed` ETH + `seed` BAL in each. */
async function setup(seed = 100) {
  const connection = await network.create();
  const { ethers, provider } = connection;
  const e = (n: string | number) => ethers.parseEther(String(n));
  const [owner, ...users] = await ethers.getSigners();
  const bal = (await ethers.deployContract("Balloons")) as unknown as Balloons;
  const at = [await bal.getAddress()];
  const dex = (await ethers.deployContract("DEX", at)) as unknown as DEX;
  const plus = (await ethers.deployContract("DEXPlus", at)) as unknown as DEXPlus;
  const unpacked = (await ethers.deployContract("DEXPlusUnpacked", at)) as unknown as DEXPlusUnpacked;
  for (const pool of [dex, plus, unpacked]) {
    await bal.approve(await pool.getAddress(), ethers.MaxUint256);
    await pool.init(e(seed), { value: e(seed) });
  }
  return { connection, ethers, provider, e, owner, users, bal, dex, plus, unpacked };
}

const price = (input: bigint, x: bigint, y: bigint) => (input * 997n * y) / (x * 1000n + input * 997n);

// 1. What the signature protects: change one field of a signed swap and recover the signer again.
{
  const { ethers, dex, provider, users, e } = await setup();
  const wallet = ethers.Wallet.createRandom();
  await users[0].sendTransaction({ to: wallet.address, value: e(10) });
  const chainId = BigInt((await provider.request({ method: "eth_chainId" })) as string);
  const signed = ethers.Transaction.from(
    await wallet.signTransaction({
      type: 2,
      chainId,
      nonce: 0,
      to: await dex.getAddress(),
      value: e(1),
      data: dex.interface.encodeFunctionData("ethToToken"),
      gasLimit: 100_000,
      maxFeePerGas: 10n * GWEI,
      maxPriorityFeePerGas: GWEI,
    }),
  );
  const rows: Row[] = [{ change: "none", sameSigner: signed.from === wallet.address }];
  const change = (name: string, edit: (tx: typeof signed) => void) => {
    const copy = ethers.Transaction.from(signed.serialized);
    edit(copy);
    rows.push({ change: name, sameSigner: ethers.Transaction.from(copy.serialized).from === wallet.address });
  };
  change("value 1 -> 2 ETH", tx => (tx.value = e(2)));
  change("recipient", tx => (tx.to = users[1].address));
  change("chain id", tx => (tx.chainId = 11155111n));
  change("nonce", tx => (tx.nonce = 1));
  await ethers.provider.broadcastTransaction(signed.serialized);
  let replay = "accepted";
  try {
    await ethers.provider.broadcastTransaction(signed.serialized);
  } catch (error) {
    replay = (error as Error).message.split("\n")[0].slice(0, 110);
  }
  show("signature", "1. Signature: is the recovered signer still the same?", rows);
  console.log("Sending the same signed transaction again:", replay);
  results.replay = replay;
}

// 2. State: find a provider's shares by computing the storage slot by hand.
{
  const { ethers, dex, plus, owner } = await setup();
  const slot = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(["address", "uint256"], [owner.address, 1]));
  const raw = BigInt(await ethers.provider.getStorage(await dex.getAddress(), slot));
  const packed = BigInt(await ethers.provider.getStorage(await plus.getAddress(), 0));
  const mask = 2n ** 112n - 1n;
  show("storage", "2. Raw storage compared with the contract's own answers", [
    {
      what: "DEX.liquidity[owner]",
      slot: slot.slice(0, 18) + "...",
      matches: raw === (await dex.liquidity(owner.address)),
    },
    { what: "DEXPlus.ethReserve", slot: "0, bits 0-111", matches: (packed & mask) === (await plus.ethReserve()) },
    {
      what: "DEXPlus.tokenReserve",
      slot: "0, bits 112-223",
      matches: ((packed >> 112n) & mask) === (await plus.tokenReserve()),
    },
  ]);
}

// 3. Replicated state machine: the same signed transactions in the same and in the opposite order.
{
  const wallets = Array.from({ length: 6 }, (_, i) => `0x${(i + 1).toString(16).padStart(64, "0")}`);
  const run = async (order: number[]) => {
    const { ethers, provider, dex, users, e } = await setup();
    const chainId = BigInt((await provider.request({ method: "eth_chainId" })) as string);
    const signed: string[] = [];
    for (const [i, key] of wallets.entries()) {
      const wallet = new ethers.Wallet(key);
      await users[0].sendTransaction({ to: wallet.address, value: e(20) });
      signed.push(
        await wallet.signTransaction({
          type: 2,
          chainId,
          nonce: 0,
          to: await dex.getAddress(),
          value: e(i + 1),
          data: dex.interface.encodeFunctionData("ethToToken"),
          gasLimit: 100_000,
          maxFeePerGas: 100n * GWEI,
          maxPriorityFeePerGas: GWEI,
        }),
      );
    }
    for (const i of order) await (await ethers.provider.broadcastTransaction(signed[i])).wait();
    const bal = await ethers.getContractAt("Balloons", await dex.token());
    const balances = await Promise.all(wallets.map(key => bal.balanceOf(new ethers.Wallet(key).address)));
    const digest = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(["uint256[]"], [balances]));
    return { digest, first: Number(ethers.formatEther(balances[0])), last: Number(ethers.formatEther(balances[5])) };
  };
  const forward = [0, 1, 2, 3, 4, 5];
  const rows = [];
  for (const [replica, order] of [
    ["A", forward],
    ["B", forward],
    ["C", [...forward].reverse()],
  ] as const) {
    const r = await run([...order]);
    rows.push({
      replica,
      order: order.map(i => i + 1).join(","),
      digest: r.digest.slice(0, 14),
      user1Bal: r.first,
      user6Bal: r.last,
    });
  }
  show("replicas", "3. Three replicas run the same six signed swaps", rows);
}

// 4. Ordering: a bot reads the pending transaction and places its own around it with the priority fee.
{
  const rows: Row[] = [];
  for (const kind of ["DEX", "DEXPlus"] as const) {
    const { ethers, provider, e, users, bal, dex, plus } = await setup();
    const [victim, bot] = users;
    const pool = kind === "DEX" ? dex : plus;
    const address = await pool.getAddress();
    await bal.connect(bot).approve(address, ethers.MaxUint256);
    const fair = price(e(5), e(100), e(100));
    const fee = (tip: bigint) => ({ maxFeePerGas: 100n * GWEI, maxPriorityFeePerGas: tip * GWEI, gasLimit: 200_000 });
    const buy = (who: typeof victim, value: bigint, min: bigint, tip: bigint) =>
      kind === "DEX"
        ? dex.connect(who).ethToToken({ value, ...fee(tip) })
        : plus.connect(who).ethToToken(min, FOREVER, { value, ...fee(tip) });

    await provider.request({ method: "evm_setAutomine", params: [false] });
    const victimTx = await buy(victim, e(5), (fair * 99n) / 100n, 2n);

    // The bot knows nothing except what is public: the pending block.
    const pending = (await provider.request({ method: "eth_getBlockByNumber", params: ["pending", true] })) as {
      transactions: { to: string; value: string; input: string; hash: string }[];
    };
    const seen = pending.transactions.find(tx => tx.to?.toLowerCase() === address.toLowerCase())!;
    const call = pool.interface.parseTransaction({ data: seen.input })!;
    const bought = price(e(10), e(100), e(100));
    const front = await buy(bot, e(10), 0n, 5n);
    const back =
      kind === "DEX"
        ? await dex.connect(bot).tokenToEth(bought, fee(1n))
        : await plus.connect(bot).tokenToEth(bought, 0, FOREVER, fee(1n));
    await provider.request({ method: "evm_mine" });

    const names = new Map([
      [front.hash, "bot buys"],
      [victimTx.hash, "victim buys"],
      [back.hash, "bot sells"],
    ]);
    const sentOrder = [victimTx.hash, front.hash, back.hash];
    for (const hash of names.keys()) {
      const receipt = (await ethers.provider.getTransactionReceipt(hash))!;
      rows.push({
        pool: kind,
        transaction: names.get(hash)!,
        seenByBot: hash === seen.hash ? `${call.name}, ${ethers.formatEther(seen.value)} ETH` : "",
        sent: sentOrder.indexOf(hash) + 1,
        tipGwei: hash === front.hash ? 5 : hash === victimTx.hash ? 2 : 1,
        positionInBlock: receipt.index + 1,
        result: receipt.status === 1 ? "success" : "reverted",
      });
    }
    results[`victimBal${kind}`] = Number(ethers.formatEther(await bal.balanceOf(victim.address)));
    results.victimFair = Number(ethers.formatEther(fair));
  }
  show("ordering", "4. Transaction order inside one block", rows);
  console.log(
    "Victim received:",
    results.victimBalDEX,
    "BAL on DEX,",
    results.victimBalDEXPlus,
    "on DEXPlus; fair:",
    results.victimFair,
  );
}

// 5. Contention: 19 users quote the same state and all land in the same block.
{
  const rows: Row[] = [];
  for (const tolerance of [0, 0.5, 1, 2, 5, 10]) {
    const { ethers, provider, e, users, plus } = await setup(300);
    const [quoted] = await plus.quote(true, e(1));
    const minimum = (quoted * BigInt(10_000 - tolerance * 100)) / 10_000n;
    await provider.request({ method: "evm_setAutomine", params: [false] });
    const sent = [];
    for (const user of users)
      sent.push(await plus.connect(user).ethToToken(minimum, FOREVER, { value: e(1), gasLimit: 200_000 }));
    await provider.request({ method: "evm_mine" });
    const receipts = await Promise.all(sent.map(tx => ethers.provider.getTransactionReceipt(tx.hash)));
    const ok = receipts.filter(r => r!.status === 1);
    const failed = receipts.filter(r => r!.status === 0);
    const sum = (list: typeof receipts) => list.reduce((total, r) => total + Number(r!.gasUsed), 0);
    rows.push({
      tolerancePct: tolerance,
      users: users.length,
      sameBlock: new Set(receipts.map(r => r!.blockNumber)).size === 1,
      succeeded: ok.length,
      gasWastedPct: Math.round((sum(failed) / sum(receipts)) * 1000) / 10,
      gasPerFailure: failed.length ? Math.round(sum(failed) / failed.length) : 0,
    });
  }
  show("contention", "5. Swaps that succeed when everyone uses the same block", rows);
}

// 6. Where the gas goes, opcode by opcode, and how much data one transaction leaves behind.
{
  const { connection, ethers, e, users, bal, dex, plus, unpacked } = await setup();
  const [user] = users;
  await bal.transfer(user.address, e(50));
  for (const pool of [dex, plus, unpacked]) await bal.connect(user).approve(await pool.getAddress(), ethers.MaxUint256);
  const d = dex.connect(user);
  const rows: Row[] = [];
  const data: Row[] = [];

  type Step = { op: string; gas: number; gasCost: number; depth: number; stack: string[] };
  const profile = async (hash: string) => {
    const trace = (await connection.provider.request({
      method: "debug_traceTransaction",
      params: [hash, { disableMemory: true, disableStorage: true }],
    })) as { structLogs: Step[] };
    const cost: Record<string, number> = { sload: 0, sstore: 0, call: 0, log: 0, compute: 0 };
    let writes = 0;
    let reads = 0;
    trace.structLogs.forEach((step, i) => {
      const next = trace.structLogs[i + 1];
      let own = step.gasCost;
      if (/CALL$/.test(step.op) && next?.depth > step.depth) own = step.gasCost - next.gas; // leave out the gas handed over
      if (step.op === "SLOAD") reads++;
      if (step.op === "SSTORE") writes++;
      const key =
        step.op === "SLOAD"
          ? "sload"
          : step.op === "SSTORE"
            ? "sstore"
            : /CALL$/.test(step.op)
              ? "call"
              : /^LOG/.test(step.op)
                ? "log"
                : "compute";
      cost[key] += own;
    });
    return { cost, reads, writes };
  };

  const measure = async (pool: string, action: string, send: () => Promise<{ hash: string }>) => {
    await send(); // the first call fills empty slots; the second one is measured
    const { hash } = await send();
    const receipt = (await ethers.provider.getTransactionReceipt(hash))!;
    const tx = (await ethers.provider.getTransaction(hash))!;
    const { cost, reads, writes } = await profile(hash);
    const calldata = ethers.getBytes(tx.data);
    const input = calldata.reduce((sum, byte) => sum + (byte === 0 ? 4 : 16), 0);
    rows.push({
      pool,
      action,
      gasUsed: Number(receipt.gasUsed),
      base: 21_000 + input,
      ...cost,
      refund: 21_000 + input + Object.values(cost).reduce((a, b) => a + b, 0) - Number(receipt.gasUsed),
      reads,
      writes,
    });
    if (action === "swap ETH")
      data.push({
        pool,
        signedTxBytes: ethers.dataLength(ethers.Transaction.from(tx).serialized),
        calldataBytes: calldata.length,
        logBytes: receipt.logs.reduce((sum, log) => sum + 20 + 32 * log.topics.length + ethers.dataLength(log.data), 0),
        logs: receipt.logs.length,
      });
  };

  await measure("DEX", "swap ETH", () => d.ethToToken({ value: e(1) }));
  await measure("DEX", "swap BAL", () => d.tokenToEth(e(1)));
  await measure("DEX", "add", () => d.deposit({ value: e(1) }));
  await measure("DEX", "remove", () => d.withdraw(e("0.4")));
  for (const [name, pool] of [
    ["Unpacked", unpacked],
    ["DEXPlus", plus],
  ] as const) {
    const p = pool.connect(user) as DEXPlus;
    await measure(name, "swap ETH", () => p.ethToToken(0, FOREVER, { value: e(1) }));
    await measure(name, "swap BAL", () => p.tokenToEth(e(1), 0, FOREVER));
    await measure(name, "add", () => p.addLiquidity(ethers.MaxUint256, 0, FOREVER, { value: e(1) }));
    await measure(name, "remove", () => p.removeLiquidity(e("0.4"), 0, 0, FOREVER));
  }
  show("gas", "6a. Gas by type of operation", rows);
  show("data", "6b. Data of one ETH to BAL swap", data);

  // A user's first swap also has to create a new BAL balance slot.
  const first = await (await dex.connect(users[5]).ethToToken({ value: e(1) })).wait();
  results.firstSwapGas = Number(first!.gasUsed);
  console.log("Gas of a user's first swap on DEX (creates a new storage slot):", results.firstSwapGas);
}

// 7. Reentrancy: an attacker owning 10% of the pool calls withdraw again while it is being paid.
{
  const rows: Row[] = [];
  for (const kind of ["VulnerableDEX", "DEX", "DEXPlus"] as const) {
    const { ethers, e, bal } = await setup();
    const pool = await ethers.deployContract(kind, [await bal.getAddress()]);
    const address = await pool.getAddress();
    await bal.approve(address, ethers.MaxUint256);
    await pool.init(e(90), { value: e(90) });
    const attacker = await ethers.deployContract("WithdrawAttacker", [address, await bal.getAddress()]);
    await bal.transfer(await attacker.getAddress(), e(11));
    const io = pool.interface;
    await attacker.join(
      kind === "DEXPlus"
        ? io.encodeFunctionData("addLiquidity", [ethers.MaxUint256, 0, FOREVER])
        : io.encodeFunctionData("deposit"),
      { value: e(10) },
    );
    const shares: bigint = await pool.liquidity(await attacker.getAddress());
    const withdraw =
      kind === "DEXPlus"
        ? io.encodeFunctionData("removeLiquidity", [shares, 0, 0, FOREVER])
        : io.encodeFunctionData(kind === "DEX" ? "withdraw" : "withdrawUnsafe", [shares]);
    const before = await ethers.provider.getBalance(address);
    let result = "success";
    try {
      await attacker.attack(withdraw, 9);
    } catch (error) {
      result = "reverted: " + ((error as Error).message.match(/custom error '(\w+)/)?.[1] ?? "unknown");
    }
    const after = await ethers.provider.getBalance(address);
    rows.push({
      pool: kind,
      ownedEth: 10,
      takenEth: Number(ethers.formatEther(before - after)),
      reentries: Number(await attacker.reentries()),
      attack: result,
    });
  }
  show("reentrancy", "7. Reentrancy on withdraw (the attacker owns 10 of 100 ETH)", rows);
}

// 8. Rounding: the first depositor makes the second one's shares round down to zero.
{
  const { ethers, e, bal, users } = await setup();
  const [victim, attacker] = users;
  const rows: Row[] = [];
  for (const kind of ["DEX", "DEXPlus"] as const) {
    const pool = await ethers.deployContract(kind, [await bal.getAddress()]);
    for (const user of [victim, attacker]) {
      await bal.transfer(user.address, e(5));
      await bal.connect(user).approve(await pool.getAddress(), ethers.MaxUint256);
    }
    let shares: bigint, victimEth: bigint, attackerEth: bigint;
    if (kind === "DEX") {
      const p = pool as unknown as DEX;
      await p.connect(attacker).init(1000, { value: 1 });
      await p.connect(attacker).ethToToken({ value: e(1) });
      await p.connect(victim).deposit({ value: e(1) });
      shares = await p.liquidity(victim.address);
      victimEth = (await p.connect(victim).withdraw.staticCall(shares))[0];
      attackerEth = (await p.connect(attacker).withdraw.staticCall(1))[0];
    } else {
      const p = pool as unknown as DEXPlus;
      await p.connect(attacker).init(1001, { value: 1001 });
      await p.connect(attacker).ethToToken(0, FOREVER, { value: e(1) });
      await p.connect(victim).addLiquidity(ethers.MaxUint256, 1, FOREVER, { value: e(1) });
      shares = await p.liquidity(victim.address);
      victimEth = (await p.connect(victim).removeLiquidity.staticCall(shares, 0, 0, FOREVER))[0];
      attackerEth = (await p.connect(attacker).removeLiquidity.staticCall(1, 0, 0, FOREVER))[0];
    }
    rows.push({
      pool: kind,
      victimShares: Number(shares),
      victimEth: Number(ethers.formatEther(victimEth)),
      attackerEth: Number(ethers.formatEther(attackerEth)),
    });
  }
  show("rounding", "8. First depositor (the attacker spends 1 ETH, the victim deposits 1 ETH)", rows);
}

if (process.env.SIMULATE_JSON) writeFileSync(process.env.SIMULATE_JSON, JSON.stringify(results, null, 2));
