// 标准版/豪华VIP 任务中心（gateway.kugou.com/mstc/musicsymbol/v1）公共常量与请求构造
// 协议与常量取自 std-vip-gift 插件（Oneday5799）：md5(key + 排序后 k=v 直拼 + body + key)
// 文件名以下划线开头，server.js 自动跳过、不注册为路由。
const crypto = require('crypto');

const TASKID = 2238;
const DEFAULT_GIFT_ID = 3518;
const SOURCE = '5';
const SOURCE_GIFT = '71';
const TICKET_SALT = 't6us8yan^mEtWj7P';
const UA_BASE = 'Android16-AndroidPhone-20909-130-0-HippyWebFragment#661004247/958959317/528178838/350369493/939954335-';
const UA_H5 = UA_BASE + 'mobileCallProtocol-wifi';
const UA_POST = UA_BASE + 'MusicalNoteProtocol-wifi';
// H5 协议族（web 盐签名 + H5 公共参数 + 毫秒 clienttime）；其余走 POST 族（android 标准盐 + 秒 clienttime）
const H5_PATHS = new Set(['/system/infos', '/task/sign_state', '/system/extra_tasks', '/task/info', '/gift/excharge']);

// 固定 user_label 设备指纹（原样拷贝自插件 tr 对象）
const USER_LABEL = {
  val1: 0, val2: 1, val3: 0, val4: 0, val5: 0, val6: 131072, val7: 0, val8: 0, val9: 0, val10: 0,
  val11: 0, val12: 0, val13: 0, val14: 0, val15: 0, val16: 0, val17: 0, val18: 0, val19: 0, val20: 0,
  val21: 1795103972, val22: 0, val23: 1024, val24: 0, val25: 524482, val26: 1073741824, val27: 0, val28: 16, val29: 0, val30: 328,
  val31: 917504, val32: 128, val33: 44056576, val34: 19136524, val35: 8704, val36: 553648128, val37: 2232352, val38: 1024, val39: 196608, val40: 130,
  val41: 0, val42: 0, val43: 37748736, val44: 0, val45: 805441536, val46: 1024, val47: 0, val48: 536870912, val49: 393216,
};

// md5(str) 32位 hex → 十进制字符串（等价 util.calculateMid）
const decimalMd5 = (str) => BigInt('0x' + crypto.createHash('md5').update(String(str)).digest('hex')).toString();

function makeTicket(userid, sec) {
  return crypto.createHash('md5').update(`${String(userid)}${TASKID}${String(sec)}${TICKET_SALT}`).digest('hex');
}

function buildMusicsymbolRequest(params, { path, method, extraParams, body }) {
  const cookie = params?.cookie || {};
  const token = String(cookie.token || '');
  const userid = String(cookie.userid || '');
  const isH5 = H5_PATHS.has(path);
  const rand = (n) => Math.floor(Math.random() * n);

  const query = {
    dfid: String(cookie.dfid || '-'),
    mid: String(cookie.KUGOU_API_MID || decimalMd5('kg-mid:' + token)),
    uuid: isH5 ? String(cookie.KUGOU_API_GUID || '-') : '-',
    appid: '1005',
    clientver: '20909',
    clienttime: isH5
      ? String(Date.now() + rand(5001) - 2500)
      : String(Math.floor(Date.now() / 1000) + rand(7) - 3),
    userid,
    token,
  };
  if (!isH5) query.from = 'client';
  if (path === '/task/submit') {
    query.vip_user_type = '0';
    query.support_more_count = '1';
  }
  if (isH5) {
    query.srcappid = '2919';
    query.framework = 'hp';
    query.appver = '1069';
    query.target_ver = '2';
  }
  Object.assign(query, extraParams || {});

  const bodyStr = body != null ? JSON.stringify(body) : '';
  return {
    baseURL: 'https://gateway.kugou.com',
    url: '/mstc/musicsymbol/v1' + path,
    method: method || (bodyStr ? 'POST' : 'GET'),
    params: query,
    data: bodyStr || undefined,
    encryptType: isH5 ? 'web' : 'android',
    clearDefaultParams: true,
    headers: {
      'User-Agent': isH5 ? UA_H5 : UA_POST,
      ...(bodyStr ? { 'Content-Type': 'application/json; charset=utf-8' } : {}),
    },
    cookie,
  };
}

module.exports = {
  TASKID,
  DEFAULT_GIFT_ID,
  SOURCE,
  SOURCE_GIFT,
  USER_LABEL,
  decimalMd5,
  makeTicket,
  buildMusicsymbolRequest,
};
