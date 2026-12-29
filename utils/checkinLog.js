import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

const HEADER =
  "# 签到记录\n\n> 由 main workflow 每天自动追加，记录每个账号当日领取结果，方便不回看 Actions 日志也能核对。\n\n" +
  "| 日期 | 账号 | VIP到期时间 | 听歌 | 领取次数 |\n|---|---|---|---|---|\n";

const STD_HEADER_MARK = "| 日期 | 账号 | 结果 | 进度 | 说明 |";
const STD_HEADER =
  "\n## 标准版/豪华VIP\n\n" + STD_HEADER_MARK + "\n|---|---|---|---|---|\n";

function cell(value) {
  // 防止 | 破坏 markdown 表格
  return String(value ?? "—").replace(/\|/g, "\\|");
}

function appendNewLines(file, lines) {
  // 同一天可能被"主时段+兜底时段"或手动重跑多次触发，重复行不再追加
  const seen = new Set(readFileSync(file, "utf8").split("\n").map((l) => l.trimEnd()));
  const fresh = lines.filter((l) => !seen.has(l.trimEnd()));
  if (fresh.length > 0) {
    appendFileSync(file, fresh.join("\n") + "\n");
  }
}

function writeCheckinLog(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    return;
  }
  // 运行时读取路径，避免模块顶层求值导致的 env 设置时机问题
  const file = process.env.CHECKIN_LOG_FILE || "checkin-log.md";
  if (!existsSync(file)) {
    writeFileSync(file, HEADER);
  }
  const lines = entries.map(
    (e) =>
      `| ${cell(e.date)} | ${cell(e.account)} | ${cell(e.vipEnd)} | ${cell(e.listen)} | ${cell(e.adCount)} |`
  );
  appendNewLines(file, lines);
}

function writeStdCheckinLog(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    return;
  }
  const file = process.env.CHECKIN_LOG_FILE || "checkin-log.md";
  if (!existsSync(file)) {
    writeFileSync(file, HEADER);
  }
  const text = readFileSync(file, "utf8");
  if (!text.includes(STD_HEADER_MARK)) {
    appendFileSync(file, STD_HEADER);
  }
  const lines = entries.map(
    (e) =>
      `| ${cell(e.date)} | ${cell(e.account)} | ${cell(e.result)} | ${cell(e.progress)} | ${cell(e.message)} |`
  );
  appendNewLines(file, lines);
}

export { writeCheckinLog, writeStdCheckinLog };
