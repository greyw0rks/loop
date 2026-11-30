import {chromium} from "@playwright/test";
import {mkdir} from "node:fs/promises";

const url = process.env.LOOP_PREVIEW_URL || "http://localhost:3093";
const browser = await chromium.launch({headless: true, executablePath: process.env.LOOP_CHROMIUM});
const record = process.env.LOOP_CAPTURE_DEMO === "1";
const context = await browser.newContext({viewport: {width: 1440, height: 900},
  recordVideo: record ? {dir: ".data/record", size: {width: 1440, height: 900}} : undefined});
const page = await context.newPage();
const hold = (ms) => record ? page.waitForTimeout(ms) : Promise.resolve();
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const button = (name) => page.getByRole("button", {name, exact: true});
const confirmed = () => page.getByRole("status").filter({hasText: "Transaction confirmed."}).waitFor({timeout: 20000});
await mkdir(".data", {recursive: true});
try {
  await page.goto(url, {waitUntil: "domcontentloaded", timeout: 90000});
  await button("Use demo account").click({timeout: 30000});
  await page.getByRole("status").filter({hasText: "Local demo account connected."}).waitFor();
  await button("Open demo position").or(page.getByText("WETH / dUSD", {exact: true})).first().waitFor();
  if (await button("Open demo position").isVisible()) {
    await button("Open demo position").click();
    await confirmed();
  }
  await page.getByText("WETH / dUSD", {exact: true}).waitFor();
  await hold(3500);
  await page.screenshot({path: ".data/loop-desktop.png"});
  await button("Manage protection").click();
  if (await button("Get demo tokens").isVisible()) {
    await button("Get demo tokens").click();
    await confirmed();
    await button("Deposit").click();
    await confirmed();
  }
  if (await button("Activate policy").isVisible()) {
    await button("Activate policy").click();
    await confirmed();
  }
  await page.getByText("Armed", {exact: true}).waitFor();
  await hold(4500);
  await button("Simulator").click();
  await button("Reset to $2,000").click();
  await page.getByRole("status").filter({hasText: "Price update confirmed"}).waitFor({timeout: 20000});
  await button("25%").click();
  await hold(4000);
  await button("Apply price on-chain").click();
  await page.getByRole("status").filter({hasText: "Price update confirmed"}).waitFor({timeout: 20000});
  await button("View activity").click();
  await page.getByText("Repaid", {exact: true}).first().waitFor({timeout: 25000});
  await page.getByText("Repaid", {exact: true}).first().click();
  for (const trace of ["Origin", "Reactive", "Execution"]) await page.getByLabel("Copy " + trace + " hash").first().waitFor();
  await page.screenshot({path: ".data/loop-receipt.png"});
  await hold(6000);
  if (record) {
    await context.close();
    await page.video().saveAs(".data/loop-local-demo.webm");
    console.log("Recorded Loop local demo.");
    process.exitCode = 0;
  } else {
  await button("Workspace").click();
  await page.getByLabel("Wallet label").fill("Treasury");
  const watched = "0x0000000000000000000000000000000000000001";
  await page.getByLabel("EVM wallet address").fill(watched);
  await button("Add address").click();
  await page.getByRole("button", {name: /^Treasury /}).click();
  await page.getByText(/read only/).waitFor();
  await button("Close").click();
  await button("Overview").click();
  await page.setViewportSize({width: 390, height: 844});
  await page.screenshot({path: ".data/loop-mobile.png", fullPage: true});
  const width = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  if (width[0] > width[1]) throw new Error("Mobile page overflows " + width.join("/"));
  if (errors.length) throw new Error(errors.join("\n"));
  console.log("Passed wallet, demo market, reserve, policy, three linked transaction hashes, watchlist, and mobile layout.");
  }
} finally {
  await browser.close();
}
