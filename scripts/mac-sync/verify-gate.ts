// Verifikasi runtime stock-gate KV: default ON → off → on (state akhir: ON).
import { isStockGateOn, setStockGate } from "../../src/lib/stock-gate";
(async () => {
  console.log("1. default/current:", await isStockGateOn());
  await setStockGate(false);
  console.log("2. after set off  :", await isStockGateOn());
  await setStockGate(true);
  console.log("3. after set on   :", await isStockGateOn());
})().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
