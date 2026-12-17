/**
 * 多渠道通知：Bark(iOS) / Telegram / 钉钉 / Server酱(个人微信) / 邮箱SMTP(可填QQ邮箱)。
 * 全部使用 Node 内置模块 + 全局 fetch，零外部依赖；按需通过环境变量/Secrets 配置，
 * 配了哪个渠道就发哪个，未配置则静默跳过。
 */
import crypto from 'node:crypto'
import tls from 'node:tls'
import net from 'node:net'
import { printGreen, printRed, printYellow } from './colorOut.js'

/* --------------------------- 各渠道实现 --------------------------- */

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

// Server酱（Turbo 版）：消息经"Server酱"微信公众号推到个人微信
async function sendServerChan(title, content, sendkey) {
  const url = `https://sctapi.ftqq.com/${sendkey}.send`
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ title, desp: content }),
  })
  const data = await resp.json().catch(() => null)
  // Server酱 返回 {code:0,message:"",data:...}；code!=0 视为失败
  if (data && data.code !== undefined && data.code !== 0) {
    printRed(`Server酱发送失败: ${data.message || `code=${data.code}`}`)
    return false
  }
  return resp.ok
}

// WxPusher（借公众号推到个人微信）
async function sendWxPusher(title, content, appToken, uid) {
  const resp = await fetch('https://wxpusher.zjiecode.com/api/send/message', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ appToken, summary: String(title).slice(0, 20), content, contentType: 1, uids: [uid] }),
  })
  const data = await resp.json().catch(() => null)
  // 外层 code===1000 只代表请求受理；真正送达要看 data[].code（1000=成功，1001=未订阅等）
  if (!data || data.code !== 1000) {
    printRed(`WxPusher发送失败: ${(data && data.msg) || `HTTP ${resp.status}`}`)
    return false
  }
  const items = Array.isArray(data.data) ? data.data : []
  const bad = items.find((it) => it && it.code !== 1000)
  if (bad) {
    printRed(`WxPusher未送达: ${bad.status || `code=${bad.code}`}`)
    return false
  }
  return true
}

// 邮箱 SMTP（node:net/node:tls 实现的最小客户端，支持隐式TLS 465 与 STARTTLS 587/25）
function sendMailSMTP(title, content, cfg) {
  return new Promise((resolve, reject) => {
    const { host, port, user, pass, to } = cfg
    const from = user
    const subject = `=?UTF-8?B?${Buffer.from(title).toString('base64')}?=`
    const date = new Date().toUTCString()
    const messageId = `<${Date.now()}.${Math.random().toString(36).slice(2)}@kgcheckin>`

    // dot-stuffing：正文以 "." 开头的行必须补一个点，否则被当作数据结束符提前截断
    const safeContent = String(content).replace(/^\./gm, '..')
    const mailBody = [
      `From: ${from}`, `To: ${to}`, `Subject: ${subject}`, `Date: ${date}`,
      `Message-ID: ${messageId}`, 'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: 8bit',
      '', safeContent,
    ].join('\r\n')

    const smtpPort = Number(port) || 465
    const useSTARTTLS = smtpPort !== 465

    let state = 'GREETING'
    let buffer = ''
    let socket, tlsSocket, timer
    let completed = false, settled = false
    function finish(success, err) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      success ? resolve(true) : reject(err || new Error('SMTP 会话异常终止'))
    }

    const authCommands = [
      'AUTH LOGIN',
      Buffer.from(user).toString('base64'),
      Buffer.from(pass).toString('base64'),
      `MAIL FROM:<${from}>`,
      `RCPT TO:<${to}>`,
      'DATA',
      mailBody.replace(/\r?\n/g, '\r\n') + '\r\n.',
      'QUIT',
    ]
    let authStep = 0
    const sendCmd = (cmd) => socket.write(cmd + '\r\n')

    function processData(line) {
      const code = parseInt(line.slice(0, 3), 10)
      if (code >= 400) { socket.destroy(); finish(false, new Error(`SMTP 错误: ${line}`)); return }
      if (line[3] === '-') return // 多行响应未结束
      switch (state) {
        case 'GREETING':
          sendCmd('EHLO kgcheckin'); state = 'EHLO_SENT'; break
        case 'EHLO_SENT':
          if (useSTARTTLS) { sendCmd('STARTTLS'); state = 'STARTTLS_SENT' }
          else { state = 'AUTH'; authStep = 0; sendCmd(authCommands[authStep++]) }
          break
        case 'STARTTLS_SENT':
          if (code !== 220) { socket.destroy(); finish(false, new Error(`STARTTLS 失败: ${line}`)); return }
          tlsSocket = tls.connect({ socket, host, rejectUnauthorized: true })
          tlsSocket.setEncoding('utf8')
          tlsSocket.on('data', handleChunk)
          tlsSocket.on('end', () => finish(completed))
          tlsSocket.on('close', () => finish(completed))
          tlsSocket.on('error', (e) => finish(false, e))
          socket = tlsSocket
          sendCmd('EHLO kgcheckin'); state = 'EHLO2_SENT'; break
        case 'EHLO2_SENT':
          state = 'AUTH'; authStep = 0; sendCmd(authCommands[authStep++]); break
        case 'AUTH':
          if (authStep < authCommands.length) {
            if (authCommands[authStep] === 'QUIT') completed = true
            sendCmd(authCommands[authStep++])
          } else if (code === 221) { completed = true }
          break
      }
    }
    function handleChunk(chunk) {
      buffer += chunk
      let idx
      while ((idx = buffer.indexOf('\r\n')) !== -1) {
        const line = buffer.slice(0, idx)
        buffer = buffer.slice(idx + 2)
        processData(line)
      }
    }

    timer = setTimeout(() => { if (socket) socket.destroy(); finish(false, new Error('SMTP 超时')) }, 15000)

    socket = useSTARTTLS ? net.connect(smtpPort, host, () => {}) : tls.connect({ host, port: smtpPort, rejectUnauthorized: true }, () => {})
    socket.setEncoding('utf8')
    socket.on('data', handleChunk)
    socket.on('end', () => finish(completed))
    socket.on('close', () => finish(completed))
    socket.on('error', (e) => finish(false, e))
  })
}

/* --------------------------- 统一入口 --------------------------- */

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
  if (process.env.SERVERCHAN_SENDKEY) {
    channels.push({ name: 'Server酱', fn: () => sendServerChan(title, content, process.env.SERVERCHAN_SENDKEY) })
  }
  if (process.env.WXPUSHER_APP_TOKEN && process.env.WXPUSHER_UID) {
    channels.push({ name: 'WxPusher', fn: () => sendWxPusher(title, content, process.env.WXPUSHER_APP_TOKEN, process.env.WXPUSHER_UID) })
  }
  if (process.env.MAIL_HOST && process.env.MAIL_USER && process.env.MAIL_PASS && process.env.MAIL_TO) {
    channels.push({
      name: '邮箱', fn: () => sendMailSMTP(title, content, {
        host: process.env.MAIL_HOST, port: process.env.MAIL_PORT || 465,
        user: process.env.MAIL_USER, pass: process.env.MAIL_PASS, to: process.env.MAIL_TO,
      }),
    })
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
