import type { TranslationTable } from '../../core.ts'

export default {
  'account.guest': '访客',
  'account.button_label': 'osu! 账号',
  'account.heading': '账号',
  'account.sign_in': '用 osu! 账号登录',
  'account.signed_in': '已登录',
  'account.sign_out': '退出登录',
  'account.connecting': '连接中……',
  'account.global_rank': '全球排名',
  'account.privacy': '登录信息只保存在这个浏览器里。发往 osu! 的请求经本站一个不存储任何数据的转发；托管平台能看到经过它的请求。',
  'account.notice.state_mismatch': '登录失败：osu! 返回的结果与这个浏览器发起的请求对不上，请重试。',
  'account.notice.denied': '已在 osu! 取消登录。',
  'account.notice.exchange_failed': '登录失败：没能和 osu! 完成登录，请重试。',
  'account.notice.session_expired': 'osu! 登录已过期，请重新登录。',
  'account.refresh': '刷新我的 osu! 数据',
} satisfies TranslationTable
