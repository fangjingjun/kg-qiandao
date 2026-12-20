// 标准版任务中心：任务信息（进度/奖励/礼包）
const { TASKID, SOURCE, buildMusicsymbolRequest } = require('./_musicsymbol_common');

module.exports = (params, useAxios) =>
  useAxios(
    buildMusicsymbolRequest(params, {
      path: '/task/info',
      extraParams: { taskid: String(TASKID), source: SOURCE },
    })
  );
