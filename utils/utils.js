import { spawn } from 'child_process'

function delay(ms) {
  return new Promise(resolve => {
    setTimeout(resolve, ms)
  })
}

// 运行api服务
function startService() {

  // detached: 让 npm 及其真正的 Express 子进程成为独立进程组，便于 close_api 整组强杀
  let api = spawn("npm", ["run", "apiService"], {
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe']
  })

  api.stdout.on('data', data => {
    // console.log(`${data}`)
  })

  api.on('close', code => {
    console.log(`子进程退出, code=${code}`)
  })
  api.stderr.on('data', data => {
    // 仅记录、不在此处 throw：事件回调里 throw 会变成 uncaughtException，
    // 既无法被 main 的 try/catch 捕获，又会因 API 服务正常写 stderr 而误杀整个签到进程。
    if (process.env.KG_DEBUG) process.stderr.write(`[api] ${data}`)
  })
  return api

}

// 关闭api服务
function close_api(api) {
  if (!api || !api.pid) return
  try {
    // 杀整个进程组（npm + 真正的 Express 服务）；仅 api.kill() 只杀 npm，
    // 会导致 3000 端口一直被占，下次 startService 报 EADDRINUSE。
    process.kill(-api.pid, 'SIGKILL')
  } catch (e) {
    try { api.kill('SIGKILL') } catch (_) { /* 已退出 */ }
  }
}

// 发送请求
async function send(path, method, headers, timeoutMs = 15000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch("http://127.0.0.1:3000" + path, {
      method: method,
      headers: headers,
      signal: controller.signal
    })
    return await res.json()
  } catch (err) {
    // 不抛出：返回结构化失败体，交由调用方按 status/error_code 判定。
    // 这样请求挂起/服务异常只会让对应账号记为失败，而不会把整个签到进程打崩或卡到 job 超时。
    const reason = err && err.name === 'AbortError' ? `timeout(>${timeoutMs}ms)` : String((err && err.message) || err)
    return { status: 0, error_code: 'REQUEST_FAILED', message: reason }
  } finally {
    clearTimeout(timer)
  }
}

// 等待本地 api 服务就绪：轮询探测端口，替代盲目 delay，修冷启动竞态
async function waitForApi(base = "http://127.0.0.1:3000", timeoutMs = 20000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 2000)
      // 任意 HTTP 响应（含 4xx/5xx）都说明服务已在监听端口
      await fetch(base + "/user/detail", { method: "GET", signal: controller.signal })
      clearTimeout(timer)
      return true
    } catch (err) {
      // 连接被拒等服务未就绪，稍后重试
      await delay(500)
    }
  }
  throw new Error(`本地 API 服务在 ${timeoutMs}ms 内未就绪`)
}

export { delay, startService, close_api, send, waitForApi }
