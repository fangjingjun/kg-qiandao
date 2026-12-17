/**
 * 精简多渠道通知：Bark(iOS) / Telegram / 钉钉。
 * 全部使用 Node 内置模块 + 全局 fetch，零外部依赖；按需通过环境变量/Secrets 配置，
 * 配了哪个渠道就发哪个，未配置则静默跳过。
 */
import crypto from 'node:crypto'
import { printGreen, printRed, printYellow } from './colorOut.js'

// Bark
async function sendBark(title, content, key, group) {
  const base = key.startsWith('http') ? key : `https://api.day.app/${key}`
  const params = new URLSearchParams()
  if (group) params.set('group', group)
  const url = `${base}/${encodeURIComponent(title)}/${encodeURIComponent(content)}${params.toString() ? '?' + params.toString() : ''}`
  const resp = await fetch(url)
  return resp.ok
}

// Telegram
async function sendTelegram(title, content, botToken, chatId) {
  const resp = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text: `*${title}*\n\n${content}`, parse_mode: 'Markdown' }),
  })
  return resp.ok
}

// 钉钉机器人（支持加签）
async function sendDingTalk(title, content, key, secret) {
  let url = `https://oapi.dingtalk.com/robot/send?access_token=${key}`
  if (secret) {
    const ts = Date.now()
    const sign = crypto.createHmac('sha256', secret).update(`${ts}\n${secret}`).digest('base64')
    url += `&timestamp=${ts}&sign=${encodeURIComponent(sign)}`
  }
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ msgtype: 'markdown', markdown: { title, text: `### ${title}\n\n${content}` } }),
  })
  // 钉钉即使 HTTP 200 也可能业务失败(errcode!=0)，必须解析响应体，否则误判成功
  const data = await resp.json().catch(() => null)
  if (!data || data.errcode !== 0) {
    printRed(`钉钉发送失败: ${data?.errmsg || `HTTP ${resp.status}`}`)
    return false
  }
  return true
}

/** 发送通知到所有已配置渠道 */
async function sendNotify(title, content) {
  const channels = []
  if (process.env.BARK_KEY) {
    channels.push({ name: 'Bark', fn: () => sendBark(title, content, process.env.BARK_KEY, process.env.BARK_GROUP) })
  }
  if (process.env.TG_BOT_TOKEN && process.env.TG_CHAT_ID) {
    channels.push({ name: 'Telegram', fn: () => sendTelegram(title, content, process.env.TG_BOT_TOKEN, process.env.TG_CHAT_ID) })
  }
  if (process.env.DINGTALK_BOT_KEY) {
    channels.push({ name: '钉钉', fn: () => sendDingTalk(title, content, process.env.DINGTALK_BOT_KEY, process.env.DINGTALK_SECRET) })
  }
  if (channels.length === 0) return

  printYellow(`正在发送通知到 ${channels.length} 个渠道...`)
  const results = await Promise.allSettled(channels.map(async (ch) => ({ name: ch.name, ok: await ch.fn() })))
  let ok = 0, fail = 0
  for (const r of results) {
    if (r.status === 'fulfilled' && r.value.ok) { printGreen(`  ✓ ${r.value.name}`); ok++ }
    else {
      const name = r.status === 'fulfilled' ? r.value.name : '未知'
      const reason = r.status === 'rejected' ? (r.reason && r.reason.message) : 'HTTP错误'
      printRed(`  ✗ ${name}: ${reason}`); fail++
    }
  }
  printYellow(`通知完成: ${ok} 成功, ${fail} 失败`)
}

export { sendNotify }
