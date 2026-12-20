import { printBlue, printGreen, printMagenta, printRed, printYellow } from "./utils/colorOut.js";
import { hasSecretWriteToken, setRepoSecret } from "./utils/githubSecrets.js";
import { maskDisplayName, maskIdentifier, sanitizeForLog, summarizeResponse } from "./utils/safeLog.js";
import { close_api, delay, send, startService, waitForApi } from "./utils/utils.js";
import { writeCheckinLog, writeStdCheckinLog } from "./utils/checkinLog.js";
import { runStdAccount } from "./utils/stdCheckin.js";
import { sendNotify } from "./utils/notify.js";

async function main() {

  const USERINFO = process.env.USERINFO
  // 刷新token
  const refreshUserinfo = []
  let needRefresh = false
  if (!USERINFO) {
    throw new Error("未配置Secret")
  }
  const userinfo = JSON.parse(USERINFO)

  // 启动服务并等待就绪（避免冷启动竞态导致首个请求失败）
  const api = startService()
  try {
    await waitForApi()
  } catch (e) {
    close_api(api)
    throw e
  }

  const today = new Date();
  // 服务器时间比国内慢8小时
  today.setTime(today.getTime() + 8 * 60 * 60 * 1000)
  //日期
  const DD = String(today.getDate()).padStart(2, '0'); // 获取日
  const MM = String(today.getMonth() + 1).padStart(2, '0'); //获取月份，1 月为 0
  const yyyy = today.getFullYear(); // 获取年份
  const date = yyyy + '-' + MM + '-' + DD

  const errorMsg = {}
  const results = []
  const stdResults = []
  try {
    // 开始签到
    for (const user of userinfo) {
      // 单账号异常隔离：任一账号请求/解析出错只记该账号失败，不影响其余账号，
      // 也保证后续通知与 secret 刷新一定执行。
      try {
        let headers = { 'cookie': 'token=' + user.token + '; userid=' + user.userid }
        const userDetail = await send(`/user/detail?timestrap=${Date.now()}`, "GET", headers)
        if (userDetail?.data?.nickname == null) {
          const safeUserId = maskIdentifier(user.userid)
          printRed(`token过期或账号不存在, userid: ${safeUserId}`)
          errorMsg[safeUserId] = {
            msg: `token过期或账号不存在, userid: ${safeUserId}`,
            data: summarizeResponse(userDetail)
          }
          results.push({ date, account: safeUserId, vipEnd: "—", listen: "token过期", adCount: "—" })
          continue
        }
        const safeNickname = maskDisplayName(userDetail.data.nickname)
        printMagenta(`账号 ${safeNickname} 开始领取VIP...`)

        // 周日刷新token
        if (today.getDay() == 0) {
          const refreshToken = await send(`/login/token?timestrap=${Date.now()}`, "POST", headers)
          if (refreshToken?.status == 1) {
            if (refreshToken?.data?.token !== user.token) {
              needRefresh = true
              printYellow(`账号 ${safeNickname} 需要刷新token`)
              user.token = refreshToken.data.token
              // 用新 token 重建本次请求 headers，使后续听歌/领取使用刷新后的凭证
              headers = { 'cookie': 'token=' + user.token + '; userid=' + user.userid }
            }
          }
          refreshUserinfo.push(user)
        }

        // 开始听歌
        printYellow(`开始听歌领取VIP...`)
        // 听歌获取vip
        const listen = await send(`/youth/listen/song?timestrap=${Date.now()}`, "GET", headers)

        let listenResult
        if (listen.status === 1) {
          listenResult = "领取成功"
          printGreen("听歌领取成功")
        } else if (listen.error_code === 130012) {
          listenResult = "今日已领取"
          printGreen("今日已领取")
        } else {
          listenResult = "失败"
          errorMsg[`${safeNickname} listen`] = summarizeResponse(listen)
          printRed("听歌领取失败")
        }

        printYellow("开始领取VIP...")
        let adCount = 0
        for (let i = 1; i <= 8; i++) {
          // ad获取vip
          const ad = await send(`/youth/vip?timestrap=${Date.now()}`, "GET", headers)
          if (ad.status === 1) {
            adCount++
            printGreen(`第${i}次领取成功`)
            if (i != 8) {
              await delay(30 * 1000)
            }
          } else if (ad.error_code === 30002) {
            printGreen("今天次数已用光")
            break
          } else {
            printRed(`第${i}次领取失败`)
            errorMsg[`${safeNickname} ad`] = summarizeResponse(ad)
            break
          }
        }

        const vip_details = await send(`/user/vip/detail?timestrap=${Date.now()}`, "GET", headers)
        let vipEnd
        if (vip_details.status === 1) {
          vipEnd = vip_details.data?.busi_vip?.[0]?.vip_end_time || "未知"
          printBlue(`今天是：${date}`)
          printBlue(`VIP到期时间：${vipEnd}\n`)
        } else {
          vipEnd = "查询失败"
          printRed("获取失败\n")
          errorMsg[`${safeNickname} vip_details`] = summarizeResponse(vip_details)
        }

        results.push({ date, account: safeNickname, vipEnd, listen: listenResult, adCount })
      } catch (err) {
        const safeUserId = maskIdentifier(user.userid || '未知')
        printRed(`账号 ${safeUserId} 处理异常: ${err && err.message ? err.message : String(err)}`)
        errorMsg[safeUserId] = { msg: '处理异常', error: err && err.message ? err.message : String(err) }
        results.push({ date, account: safeUserId, vipEnd: "—", listen: "异常", adCount: "—" })
        continue
      }
    }

    // ===== 标准版/豪华VIP 任务中心签到（配置了 STD_USERINFO 才跑；异常隔离，不影响概念版） =====
    const STD_USERINFO = process.env.STD_USERINFO
    if (STD_USERINFO) {
      let stdUsers = []
      try {
        const parsed = JSON.parse(STD_USERINFO)
        stdUsers = Array.isArray(parsed) ? parsed : [parsed]
      } catch (e) {
        console.error("STD_USERINFO 解析失败:", String((e && e.message) || e))
      }
      for (const stdUser of stdUsers) {
        try {
          stdResults.push(await runStdAccount(stdUser, date))
        } catch (err) {
          stdResults.push({
            date,
            account: maskIdentifier(stdUser?.userid || "未知"),
            result: "异常",
            progress: "-",
            message: String((err && err.message) || err).slice(0, 120)
          })
        }
      }
    }

  } finally {
    close_api(api)
    // 无论本轮是否有异常，都把已收集到的账号结果落盘，供后续 commit 留痕
    try {
      writeCheckinLog(results)
    } catch (e) {
      printRed(`写入签到记录失败: ${String((e && e.message) || e)}`)
    }
    try {
      writeStdCheckinLog(stdResults)
    } catch (e) {
      printRed(`写入标准版签到记录失败: ${String((e && e.message) || e)}`)
    }
  }

  // 更新secret <USERINFO>
  if (refreshUserinfo.length > 0 && needRefresh) {

    if (hasSecretWriteToken()) {
      const userinfoJSON = JSON.stringify(refreshUserinfo)
      try {
        setRepoSecret("USERINFO", userinfoJSON)
        printGreen("secret <USERINFO> token刷新成功")
      } catch (error) {
        printRed("token刷新失败")
        console.dir(sanitizeForLog({ message: error.message }), { depth: null })
        throw new Error("secret <USERINFO> token刷新失败")
      }
    } else {
      printYellow("存在账号需要刷新token，但是未配置PAT，未刷新token最多两个月后过期")
    }

  }

  // 构建并发送通知（放在 secret 更新之后、抛错之前，确保始终执行）
  const successCount = results.filter(r => r.listen === '领取成功' || r.listen === '今日已领取').length
  const failCount = results.length - successCount
  const stdIssue = stdResults.some(r => r.result === '失败' || r.result === '异常')
  const title = `酷狗签到${failCount > 0 || stdIssue ? '异常' : '成功'} ${date}`
  let content = `📅 ${date}\n📊 账号 ${results.length}｜✅ ${successCount}｜❌ ${failCount}`
  for (const r of results) {
    content += `\n\n【${r.account}】\n  🎵 听歌: ${r.listen}\n  🎁 领取: ${r.adCount} 次\n  ⏰ VIP到期: ${r.vipEnd}`
  }
  for (const r of stdResults) {
    content += `\n\n【标准版·${r.account}】\n  🎁 豪华VIP: ${r.result}`
      + (r.progress && r.progress !== '-' ? ` · 进度 ${r.progress}` : '')
      + (r.message ? ` · ${r.message}` : '')
  }
  try {
    await sendNotify(title, content)
  } catch (e) {
    printYellow(`通知发送异常: ${e && e.message ? e.message : String(e)}`)
  }

  if (Object.keys(errorMsg).length > 0) {
    printRed("异常信息如下:")
    console.dir(sanitizeForLog(errorMsg), { depth: null })
    throw new Error("领取异常")
  }
}

main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1) })

