// 标准版任务中心：礼包详情（金币/可兑换/各类上限）
const { DEFAULT_GIFT_ID, buildMusicsymbolRequest } = require('./_musicsymbol_common');

module.exports = (params, useAxios) =>
  useAxios(
    buildMusicsymbolRequest(params, {
      path: '/gift/detail',
      extraParams: { gift_id: String(params?.gift_id || DEFAULT_GIFT_ID) },
    })
  );
