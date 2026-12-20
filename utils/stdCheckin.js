// 标准版/豪华VIP 任务中心签到（逻辑照 std-vip-gift 插件）
// 流程：task/info -> gift/detail(预检上限) -> 逐档 task/submit 攒金币 -> 随机等待 -> gift/detail -> gift/excharge -> task/info 复核
import { delay, send } from "./utils.js";
import { maskDisplayName, maskIdentifier } from "./safeLog.js";

const DEFAULT_GIFT_ID = 3518;

function parseResp(res) {
  const body = res && typeof res === "object" ? res : {};
  const status = Number(body.status ?? 0);
  const errcode = Number(body.errcode ?? body.error_code ?? 0);
  const error = String(body.error ?? body.msg ?? body.message ?? "");
  const data = body.data && typeof body.data === "object" ? body.data : {};
  return { ok: status === 1, status, errcode, error, data };
}

function parseTaskInfo(r) {
  const base = { eligible: false, message: "", done: 0, max: 5, unitCoins: 1000, giftId: DEFAULT_GIFT_ID, exchangeStatus: 0, orderNo: "" };
  if (!r.ok) {
    if (r.errcode === 11005) base.message = "该账号暂无领取资格";
    else if (r.errcode === 11002) base.message = "标准版登录态已失效，请重新扫码登录";
    else base.message = "状态查询失败" + (r.errcode ? `（${r.errcode}）` : "") + (r.error ? `：${r.error}` : "");
    return base;
  }
  const state = r.data.state && typeof r.data.state === "object" ? r.data.state : {};
  const profile = r.data.profile && typeof r.data.profile === "object" ? r.data.profile : {};
  const done = Math.floor(Number(state.done_count ?? 0)) || 0;
  const max = Math.floor(Number(state.max_done_count ?? profile.max_done_count ?? 5)) || 5;
  const awards = Array.isArray(state.awards) ? state.awards : [];
  const firstCoins = Math.floor(Number(awards[0]?.coins ?? 1000));
  const unitCoins = firstCoins > 0 ? firstCoins : 1000;
  const lastAward = awards[max - 1] && typeof awards[max - 1] === "object" ? awards[max - 1] : {};
  const extraGift = lastAward.extra_gift && typeof lastAward.extra_gift === "object" ? lastAward.extra_gift : {};
  const giftId = Math.floor(Number(extraGift.gift_id ?? DEFAULT_GIFT_ID)) || DEFAULT_GIFT_ID;
  const exchangeStatus = Math.floor(Number(extraGift.exchange_status ?? 0)) || 0;
  const orderNo = String(extraGift.exchange_order_no ?? "");

  if (!done && awards.length === 0 && Object.keys(state).length === 0) {
    return { ...base, message: "该账号暂无领取资格" };
  }
  return { eligible: true, message: "", done, max, unitCoins, giftId, exchangeStatus, orderNo };
}

function parseGiftDetail(r) {
  if (!r.ok) {
    return {
      ok: false, canExchange: false, coins: 0, name: "",
      weekExceeded: false, dayLimitHit: false, userLimitHit: false, intervalExceeded: false,
      message: "礼品详情查询失败" + (r.errcode ? `（${r.errcode}）` : "") + (r.error ? `：${r.error}` : ""),
    };
  }
  const d = r.data;
  return {
    ok: true,
    canExchange: d.can_excharge !== false,
    coins: Math.floor(Number(d.coins ?? 0)) || 0,
    name: String(d.name ?? ""),
    weekExceeded: d.week_limit_exceeded === true,
    dayLimitHit: d.day_user_limit_hit === true,
    userLimitHit: d.user_limit_hit === true,
    intervalExceeded: d.exchange_interval_exceeded === true,
    message: "",
  };
}

function limitReason(g) {
  if (g.dayLimitHit) return "今日已达兑换上限";
  if (g.weekExceeded) return "本周已兑换过（每周一刷新）";
  if (g.userLimitHit) return "已达账号兑换上限";
  if (g.intervalExceeded) return "未到兑换间隔";
  return "不满足兑换条件";
}

function submitCoins(r) {
  if (!r.ok) return 0;
  const awards = r.data.awards && typeof r.data.awards === "object" ? r.data.awards : {};
  return Math.floor(Number(awards.coins ?? 0)) || 0;
}

function parseExcharge(r) {
  if (r.ok) return { ok: true, orderNo: String(r.data.order_no ?? ""), alreadyClaimed: false, message: "" };
  if (r.errcode === 61016) {
    return { ok: false, orderNo: "", alreadyClaimed: true, message: "今天的豪华VIP已经领取过了，不要重复领取" };
  }
  return {
    ok: false, orderNo: "", alreadyClaimed: false,
    message: "兑换失败" + (r.errcode ? `（${r.errcode}）` : "") + (r.error ? `：${r.error}` : ""),
  };
}

function accountLabel(account, fallbackUserid) {
  if (account?.nickname) return maskDisplayName(account.nickname);
  return maskIdentifier(fallbackUserid || account?.userid || "未知");
}

export async function runStdAccount(account, date) {
  const out = { date, account: accountLabel(account), result: "失败", progress: "-", message: "" };
  const headers = {
    cookie: `token=${account.token}; userid=${account.userid}; dfid=${account.dfid || "-"}; KUGOU_API_MID=${account.mid || ""}; KUGOU_API_GUID=${account.guid || ""}`,
  };
  const get = (path, qs = "") => send(`${path}?timestrap=${Date.now()}${qs}`, "GET", headers);
  const post = (path, qs = "") => send(`${path}?timestrap=${Date.now()}${qs}`, "POST", headers);

  // 1. 任务状态
  const info0 = parseTaskInfo(parseResp(await get("/musicsymbol/task/info")));
  if (!info0.eligible) {
    out.result = "未领取";
    out.message = info0.message || "不符合领取条件";
    return out;
  }
  out.progress = `${info0.done}/${info0.max}`;
  if (info0.exchangeStatus === 2) {
    out.result = "今日已领";
    out.message = "今天的豪华VIP已经领取过了" + (info0.orderNo ? `（单号 ${info0.orderNo}）` : "");
    return out;
  }

  // 2. 礼品详情预检（周/日/账号/间隔上限）
  const gd0 = parseGiftDetail(parseResp(await get("/musicsymbol/gift/detail", `&gift_id=${info0.giftId}`)));
  if (gd0.ok && (gd0.weekExceeded || gd0.dayLimitHit || gd0.userLimitHit || gd0.intervalExceeded)) {
    out.result = "未达条件";
    out.message = `当前不可领取（${limitReason(gd0)}）`;
    return out;
  }

  // 3. 逐档提交进度
  let done = info0.done;
  const max = info0.max;
  for (let i = done; i < max; i++) {
    const r = parseResp(await post("/musicsymbol/task/submit", `&show_coins=${info0.unitCoins}`));
    const got = submitCoins(r);
    if (!r.ok || got <= 0) {
      out.result = "失败";
      out.progress = `${i}/${max}`;
      out.message = `进度 ${i + 1}/${max} 提交失败` + (r.errcode ? `（${r.errcode}）` : "") + (r.error ? `：${r.error}` : "");
      return out;
    }
    done = i + 1;
    out.progress = `${done}/${max}`;
    if (i < max - 1) await delay(2000 + Math.floor(Math.random() * 3000));
  }

  // 4. 重新取任务状态校正进度
  const info1 = parseTaskInfo(parseResp(await get("/musicsymbol/task/info")));
  if (info1.eligible) {
    done = Math.max(done, info1.done);
    out.progress = `${done}/${info1.max}`;
  }

  // 5. 随机等待后取金币并兑换
  await delay(5000 + Math.floor(Math.random() * 10000));
  const gd = parseGiftDetail(parseResp(await get("/musicsymbol/gift/detail", `&gift_id=${info0.giftId}`)));
  if (!gd.ok) {
    out.result = "失败";
    out.message = gd.message;
    return out;
  }
  if (!gd.canExchange) {
    out.result = "未达条件";
    out.message = `当前不可领取（${limitReason(gd)}）`;
    return out;
  }

  const ex = parseExcharge(parseResp(await post("/musicsymbol/gift/excharge", `&gift_id=${info0.giftId}&coins=${gd.coins}`)));
  if (ex.alreadyClaimed) {
    out.result = "今日已领";
    out.message = ex.message;
    return out;
  }
  if (!ex.ok) {
    out.result = "失败";
    out.message = ex.message;
    return out;
  }

  // 6. 复核
  const info2 = parseTaskInfo(parseResp(await get("/musicsymbol/task/info")));
  out.result = "已领取";
  out.message = `豪华VIP +1天 · 金币 ${gd.coins}` + (ex.orderNo ? ` · 单号 ${ex.orderNo}` : "");
  if (info2.eligible) out.progress = `${info2.done}/${info2.max}`;
  return out;
}
