import { spawn } from 'child_process'

function delay(ms) {
  return new Promise(resolve => {
    setTimeout(resolve, ms)
  })
}

// 运行api服务
function startService() {

  let api = spawn("npm", ["run", "apiService"])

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
  api.kill()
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

export { delay, startService, close_api, send }
