import type { TranslationTable } from '../../core.ts'

export default {
  'storage.import.beatmap_paused': '谱面导入因游玩暂停…',
  'storage.import.skin_paused': '皮肤导入因游玩暂停…',
  'storage.import.nothing_found': '没有找到可导入的谱面',
  'storage.import.beatmap_initialising': '正在导入谱面：准备中…',
  'storage.import.beatmap_progress': '正在导入谱面：已完成 {completed}/{total}',
  'storage.import.skin_initialising': '正在导入皮肤：准备中…',
  'storage.import.skin_progress': '正在导入皮肤：已完成 {completed}/{total}',
  'storage.import.failed': '导入失败',
  'storage.import.beatmap_imported_one': '导入完成：{name}',
  'storage.import.beatmap_imported_many': '导入完成：{count} 个谱面集',
  'storage.import.click_to_view': '，点击查看',
  'storage.import.complete_with_failures': '导入完成，{count} 个失败',
  'storage.import.imported_partial': '已导入 {count} 个（共 {total} 个）',
  'storage.import.bad_files_one': '{count} 个文件导入失败（无法读取、不是合法的 .osz，或没有可解析的难度）',
  'storage.import.bad_files_other': '{count} 个文件导入失败（无法读取、不是合法的 .osz，或没有可解析的难度）',

  'storage.skin.read_failed': '皮肤加载失败（{name}）：无法读取这个文件（选了之后被移走或改动过）',
  'storage.skin.load_failed': '皮肤加载失败（{name}）：{reason}',
  'storage.skin.imported_one': '已导入皮肤「{name}」',
  'storage.skin.imported_many': '已导入 {count} 个皮肤',
  'storage.skin.click_to_use_named': '，点击使用「{name}」',
  'storage.skin.now_using': '，已切换为当前皮肤',

  'storage.reimport.duplicate': '{filename}：内容与库里已有的谱面完全相同，已跳过，成绩不受影响。',

  'storage.failure.quota': '存储空间不足，数据没有保存下来——在选歌页选中一份不用的谱面集，打开底部「选项」点「删除整份谱面集」，然后再试。',
  'storage.failure.read_write': '读写本地数据时出错，刚才的数据可能没有保存或读出来——刷新页面后再试。',
  'storage.failure.unavailable': '浏览器不让本站使用本地存储，谱面、成绩和设置都存不下来——在浏览器设置里允许本站保存数据，然后刷新页面。',
  'storage.failure.unknown': '本地存储出了未能归类的错误，刚才的数据可能没有保存——刷新页面后再试。',
} satisfies TranslationTable
