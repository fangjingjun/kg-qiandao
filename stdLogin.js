import crypto from "node:crypto";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { delay, waitForApi } from "./utils/utils.js";
import { printBlue, printGreen, printMagenta, printRed, printYellow } from "./utils/colorOut.js";
import { hasSecretWriteToken, setRepoSecret } from "./utils/githubSecrets.js";

// 酷狗标准版扫码登录（协议取自 std-vip-gift 插件：appid 1005 / clientver 20489 / srcappid 2919）
const LOGIN_BASE = "https://login-user.kugou.com";
const WEB_SALT = "NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt";
const UA = "Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi";
const QR_APPID_PAGE = "1005";
const CLIENTVER = 20489;
const API_BASE = "http://127.0.0.1:3000";

const md5 = (s) => crypto.createHash("md5").update(String(s)).digest("hex");
// md5(str) hex → 十进制字符串（等价 api/util/util.js 的 calculateMid）
const decimalMd5 = (s) => BigInt("0x" + md5(s)).toString();
// web 版签名：md5(盐 + 排序后 k=v 直拼 + 盐)
const signWeb = (params) => {
  const str = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join("");
  return md5(`${WEB_SALT}${str}${WEB_SALT}`);
};
const qs = (params) => Object.keys(params).map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(params[k]))}`).join("&");
const secNow = () => Math.floor(Date.now() / 1000);

async function getJson(url, headers) {
  const ctr = new AbortController();
  const timer = setTimeout(() => ctr.abort(), 15000);
  try {
    const res = await fetch(url, { headers, signal: ctr.signal });
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function createQr(mid) {
  const t = secNow();
  const params = {
    dfid: "-",
    mid,
    uuid: "-",
    appid: "1001",
    clientver: CLIENTVER,
    clienttime: t,
    type: 1,
    plat: 4,
    qrcode_txt: "https://h5.kugou.com/apps/loginQRCode/html/index.html?appid=" + QR_APPID_PAGE + "&",
    srcappid: "2919",
  };
  params.signature = signWeb(params);
  const headers = { "User-Agent": UA, dfid: "-", mid, clienttime: String(t) };
  const json = await getJson(`${LOGIN_BASE}/v2/qrcode?${qs(params)}`, headers);
  const d = json?.data || {};
  const key = d.qrcode || d.qrcode_key || "";
  if (!key) throw new Error("二维码创建失败：" + JSON.stringify(json).slice(0, 200));
  return { key, url: `https://h5.kugou.com/apps/loginQRCode/html/index.html?qrcode=${key}&appid=${QR_APPID_PAGE}` };
}

async function pollQr(mid, key) {
  const t = secNow();
  const params = {
    dfid: "-",
    mid,
    uuid: "-",
    appid: QR_APPID_PAGE,
    clientver: CLIENTVER,
    clienttime: t,
    plat: 4,
    srcappid: "2919",
    qrcode: key,
    dev: "-",
  };
  params.signature = signWeb(params);
  const headers = { "User-Agent": UA, dfid: "-", mid, clienttime: String(t) };
  const json = await getJson(`${LOGIN_BASE}/v2/get_userinfo_qrcode?${qs(params)}`, headers);
  const d = json?.data || {};
  return {
    status: Number(d.status),
    token: String(d.token || ""),
    userid: String(d.userid || ""),
    nickname: String(d.nickname || d.nick_name || ""),
  };
}

async function printQr(url) {
  printMagenta("请用酷狗标准版 App 扫码并确认登录：");
  printBlue(url);
  try {
    const requireFromApi = createRequire(new URL("./api/package.json", import.meta.url));
    const QRCode = requireFromApi("qrcode");
    console.log(await QRCode.toString(url, { type: "terminal", small: true }));
    const pngPath = "C:/Users/PC/Desktop/kg-std-login-qr.png";
    await QRCode.toFile(pngPath, url, { width: 320, margin: 2 });
    printYellow("二维码图片已保存到桌面：kg-std-login-qr.png（打开图片即可扫）");
  } catch (e) {
    printYellow("（未生成二维码图片，请用上面的链接打开页面扫码）");
  }
}

// 通过本地 api server 的 /register/dev 拿标准版设备 dfid
async function registerDevice(token, userid, guid) {
  try {
    const res = await fetch(`${API_BASE}/register/dev?timestrap=${Date.now()}`, {
      method: "POST",
      headers: {
        cookie: `token=${token}; userid=${userid}; KUGOU_API_GUID=${guid}`,
        "content-type": "application/json",
      },
      body: "{}",
    });
    const cookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
    for (const c of cookies) {
      const m = /^dfid=([^;]+)/i.exec(c);
      if (m && m[1]) return m[1];
    }
  } catch (e) {
    printYellow("设备注册异常：" + String((e && e.message) || e));
  }
  return "-";
}

async function main() {
  const guid = crypto.randomBytes(16).toString("hex");
  const mid = decimalMd5(guid);

  const qr = await createQr(mid);
  await printQr(qr.url);

  let login = null;
  let lastStatus = null;
  for (let i = 0; i < 150; i++) {
    await delay(2000);
    let r;
    try {
      r = await pollQr(mid, qr.key);
    } catch (e) {
      printYellow("轮询异常，继续等待：" + String((e && e.message) || e));
      continue;
    }
    if (r.status !== lastStatus) {
      lastStatus = r.status;
      if (r.status === 1) printYellow("等待扫码…");
      else if (r.status === 2) printGreen("已扫码，请在手机上确认登录…");
      else if (r.status === 0) {
        printRed("二维码已过期，请重新运行 npm run stdLogin");
        return;
      }
    }
    if (r.status === 4 && r.token && r.userid && r.userid !== "0") {
      login = r;
      break;
    }
  }
  if (!login) {
    printRed("等待超时（5 分钟），请重新运行 npm run stdLogin");
    return;
  }
  printGreen(`登录成功！userid=${login.userid}${login.nickname ? " 昵称=" + login.nickname : ""}`);

  // 启动本地 api server 完成设备注册拿 dfid（直接用 node 起，避免 Windows 上 spawn("npm") ENOENT）
  let dfid = "-";
  const apiDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "api");
  let srv = null;
  try {
    srv = spawn(process.execPath, ["app.js"], { cwd: apiDir, stdio: "ignore" });
    srv.on("error", () => {});
    await waitForApi();
    dfid = await registerDevice(login.token, login.userid, guid);
  } catch (e) {
    printYellow("本地服务/设备注册失败，dfid 以 '-' 继续：" + String((e && e.message) || e));
  } finally {
    try { srv && srv.kill(); } catch (e) {}
  }

  const entry = {
    userid: login.userid,
    token: login.token,
    guid,
    mid,
    dfid,
    nickname: login.nickname || "",
  };

  // 合并已有账号（同一 userid 覆盖）
  let list = [];
  try {
    const prev = JSON.parse(process.env.STD_USERINFO || "[]");
    if (Array.isArray(prev)) list = prev;
  } catch (e) {}
  const idx = list.findIndex((x) => String(x.userid) === String(entry.userid));
  if (idx >= 0) list[idx] = entry;
  else list.push(entry);

  const json = JSON.stringify(list);
  const masked = { ...entry, token: String(login.token).slice(0, 6) + "****" + String(login.token).slice(-4) };
  printBlue("STD_USERINFO 摘要：" + JSON.stringify(masked));

  if (hasSecretWriteToken() && process.env.GITHUB_REPOSITORY) {
    try {
      setRepoSecret("STD_USERINFO", json);
      printGreen(`secret <STD_USERINFO> 已写入 ${process.env.GITHUB_REPOSITORY}`);
    } catch (e) {
      printRed("自动写入 secret <STD_USERINFO> 失败：" + String((e && e.message) || e));
      printYellow("请手动把下面 JSON 填进仓库 secret 的 STD_USERINFO：");
      printBlue(json);
    }
  } else {
    printYellow("未配置 PAT/GITHUB_REPOSITORY，无法自动写入 secret；请把下面 JSON 添加到仓库 secret 的 STD_USERINFO：");
    printBlue(json);
  }
}

main().catch((e) => {
  printRed("stdLogin 失败：" + String((e && (e.stack || e.message)) || e));
  process.exit(1);
});
