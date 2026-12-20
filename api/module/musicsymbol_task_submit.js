// 标准版任务中心：提交一档任务进度（带 ticket）
const { TASKID, SOURCE, USER_LABEL, makeTicket, buildMusicsymbolRequest } = require('./_musicsymbol_common');

module.exports = (params, useAxios) => {
  const userid = String(params?.cookie?.userid || '');
  const sec = Math.floor(Date.now() / 1000);
  const showCoins = Math.floor(Number(params?.show_coins)) || 0;

  const body = {
    taskid: TASKID,
    show_coins: showCoins,
    show_miles: 0,
    user_label: USER_LABEL,
    is_vip: 0,
    extra: {},
    framework: 'hp',
    appver: 1069,
    ticket: makeTicket(userid, sec),
  };

  return useAxios(
    buildMusicsymbolRequest(params, {
      path: '/task/submit',
      method: 'POST',
      extraParams: { source: SOURCE, clienttime: String(sec) },
      body,
    })
  );
};
