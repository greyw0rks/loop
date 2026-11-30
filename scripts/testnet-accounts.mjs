import {open, readFile, stat, unlink, writeFile} from "node:fs/promises";
import {parseEnv} from "node:util";
import {formatEther, parseAbi, parseEther} from "viem";
import {generatePrivateKey, privateKeyToAccount} from "viem/accounts";
import {BASE_RPC, LASNA_RPC, PROXY, SYSTEM, clients, checked, DATA, persist, serialize} from "./runtime.mjs";

const configFile = new URL("../.env", import.meta.url);
const exampleFile = new URL("../.env.example", import.meta.url);
const faucetAddress = "0x2afaFD298b23b62760711756088F75B7409f5967";
const faucetAbi = parseAbi(["function request(address recipient) payable"]);
const fundingFile = new URL("lasna-funding.json", DATA);
const fundingLock = new URL("lasna-funding.lock", DATA);

async function configuration() {
  try {
    return {...parseEnv(await readFile(configFile, "utf8")), ...process.env};
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    if (process.env.LOOP_BASE_PRIVATE_KEY && process.env.LOOP_LASNA_PRIVATE_KEY) return process.env;
    const template = await readFile(exampleFile, "utf8");
    const keys = ["LOOP_BASE_PRIVATE_KEY", "LOOP_LASNA_PRIVATE_KEY"];
    const contents = keys.reduce((text, name) =>
      text.replace(new RegExp("^" + name + "=$", "m"), name + "=" + (process.env[name] || generatePrivateKey())), template);
    await writeFile(configFile, contents, {flag: "wx", mode: 0o600});
    return {...parseEnv(contents), ...process.env};
  }
}

function account(config, name) {
  const key = config[name];
  if (typeof key !== "string" || !/^0x[a-fA-F0-9]{64}$/.test(key)) {
    throw new Error("Configure a dedicated testnet key in " + name + ".");
  }
  try {
    return privateKeyToAccount(key);
  } catch {
    throw new Error("Invalid secp256k1 key in " + name + ".");
  }
}

async function network(id, url, wallet, service) {
  const network = clients(id, url, wallet);
  const [chain, code, balance, gasPrice] = await Promise.all([
    network.public.getChainId(), network.public.getCode({address: service}),
    network.public.getBalance({address: wallet.address}), network.public.getGasPrice(),
  ]);
  if (chain !== id) throw new Error(network.wallet.chain.name + " RPC returned an unexpected chain.");
  if (!code || code === "0x") throw new Error(network.wallet.chain.name + " Omni provider is unavailable.");
  return {...network, balance, gasPrice};
}

async function main() {
  const command = process.argv[2] ?? "prepare";
  if (!["prepare", "fund-lasna"].includes(command)) throw new Error("Unknown testnet command.");
  const config = await configuration();
  const baseAccount = account(config, "LOOP_BASE_PRIVATE_KEY");
  const lasnaAccount = account(config, "LOOP_LASNA_PRIVATE_KEY");
  const [base, lasna] = await Promise.all([
    network(84532, config.LOOP_BASE_RPC || BASE_RPC, baseAccount, PROXY),
    network(5318007, config.LOOP_LASNA_RPC || LASNA_RPC, lasnaAccount, SYSTEM),
  ]);
  const escrowBase = parseEther(config.LOOP_BASE_FUND || "0.002");
  const escrowLasna = parseEther(config.LOOP_LASNA_FUND || "1");
  const retainedBase = escrowBase + parseEther("0.003");
  const recommendedLasna = escrowLasna + parseEther("0.1");
  const missingLasna = recommendedLasna > lasna.balance ? recommendedLasna - lasna.balance : 0n;
  const faucetValue = (missingLasna + 99n) / 100n;
  const targetBase = retainedBase + faucetValue + parseEther("0.004");
  const summary = {
    checkedAt: new Date().toISOString(),
    chains: {
      baseSepolia: {id: 84532, address: baseAccount.address, balanceETH: formatEther(base.balance), gasPriceWei: base.gasPrice,
        callbackProxy: PROXY},
      lasna: {id: 5318007, address: lasnaAccount.address, balanceLREACT: formatEther(lasna.balance), gasPriceWei: lasna.gasPrice,
        system: SYSTEM},
    },
    recommendedBaseSepoliaETH: formatEther(targetBase),
    recommendedLasnaLREACT: formatEther(recommendedLasna),
    lasnaFaucet: {chainId: 84532, address: faucetAddress, requiredBaseSepoliaETH: formatEther(faucetValue)},
  };
  await persist(new URL("testnet-readiness.json", DATA), summary);

  if (command === "prepare") {
    const file = await stat(configFile).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (file && (file.mode & 0o077)) console.log("Local .env includes wallet keys. Set its file mode to 0600.");
    console.log(serialize(summary));
    return;
  }
  if (missingLasna === 0n) {
    console.log("Lasna wallet has enough lREACT.");
    return;
  }
  const lock = await open(fundingLock, "wx");
  try {
    const past = await readFile(fundingFile, "utf8").then(JSON.parse).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (past) {
      if (past.chainId !== 84532 || past.recipient?.toLowerCase() !== lasnaAccount.address.toLowerCase()) {
        throw new Error("The recorded faucet transaction belongs to a different Lasna wallet.");
      }
      console.log(serialize(past));
      const receipt = await base.public.getTransactionReceipt({hash: past.hash}).catch(() => null);
      if (receipt?.status === "reverted") throw new Error("Recorded faucet transaction reverted. Review the receipt before replacing the funding record.");
      console.log("A Lasna funding request already exists. Check the recorded transaction and wait for the Lasna balance.");
      return;
    }
    if (faucetValue === 0n || faucetValue > parseEther("5")) throw new Error("The requested faucet value is out of range.");
    const code = await base.public.getCode({address: faucetAddress});
    if (!code || code === "0x") throw new Error("The official Base Sepolia faucet has no bytecode.");
    if (base.balance <= retainedBase + faucetValue) {
      throw new Error("Fund the Loop Base Sepolia wallet while retaining deployment and callback gas.");
    }

    const parameters = {address: faucetAddress, abi: faucetAbi, functionName: "request",
      args: [lasnaAccount.address], account: baseAccount, value: faucetValue};
    const [{request}, gas, fees] = await Promise.all([
      base.public.simulateContract(parameters), base.public.estimateContractGas(parameters), base.public.estimateFeesPerGas(),
    ]);
    const gasCap = gas + gas / 4n;
    if (base.balance <= retainedBase + faucetValue + gasCap * fees.maxFeePerGas) {
      throw new Error("Base Sepolia balance is too low for the faucet transaction and the remaining deployment reserve.");
    }
    const hash = await base.wallet.writeContract({...request, gas: gasCap, ...fees});
    const funding = {chainId: 84532, faucet: faucetAddress, recipient: lasnaAccount.address, value: faucetValue, hash};
    await persist(fundingFile, funding);
    await checked(base.public, hash);
    console.log(serialize(funding));
  } finally {
    await lock.close();
    await unlink(fundingLock);
  }
}

try {
  await main();
} catch (error) {
  console.error(error.shortMessage || error.message);
  process.exitCode = 1;
}
