import { artifacts, deployScript } from "../rocketh/deploy.js";
import { parseEther, formatEther } from "viem";

/**
 * Deploys a contract named "DiceGame" using the deployer account.
 *
 * On localhost, the deployer is a test account that is already funded.
 *
 * To deploy to a live network (e.g. `yarn deploy --network sepolia`), create a deployer account
 * with `yarn generate`, fund it, and check its balance with `yarn account`.
 */
export default deployScript(
  async env => {
    const { deployer } = env.namedAccounts;

    const diceGame = await env.deploy("DiceGame", {
      account: deployer,
      artifact: artifacts.DiceGame,
      args: [],
    });

    const getBalance = async () =>
      BigInt(
        (await env.network.provider.request({
          method: "eth_getBalance",
          params: [diceGame.address, "latest"],
        })) as `0x${string}`,
      );

    // env.deploy ignores `value`; fund the contract separately (DiceGame has receive()).
    // Only when it is empty, so running the script again does not spend another 0.05 ETH.
    if ((await getBalance()) === 0n) {
      await env.tx({
        account: deployer,
        to: diceGame.address,
        value: parseEther("0.05"),
      });
    }

    console.log("Deployed Dice Game Contract Address", diceGame.address);
    console.log("Deployed Dice Game Contract Balance", formatEther(await getBalance()));
  },
  { tags: ["DiceGame"] },
);
