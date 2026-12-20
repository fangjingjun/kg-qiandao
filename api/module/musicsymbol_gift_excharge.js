// 标准版任务中心：用金币兑换豪华VIP礼包
const { TASKID, DEFAULT_GIFT_ID, SOURCE_GIFT, buildMusicsymbolRequest } = require('./_musicsymbol_common');

module.exports = (params, useAxios) => {
  const giftId = Number(params?.gift_id) || DEFAULT_GIFT_ID;
  const coins = Math.floor(Number(params?.coins)) || 0;

  const body = {
    gift_id: giftId,
    coins,
    ad_claim: 1,
    taskid: TASKID,
  };

  return useAxios(
    buildMusicsymbolRequest(params, {
      path: '/gift/excharge',
      method: 'POST',
      extraParams: { source: SOURCE_GIFT, appver: '1070' },
      body,
    })
  );
};
