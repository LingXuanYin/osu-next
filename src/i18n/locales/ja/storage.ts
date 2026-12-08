import type { TranslationTable } from '../../core.ts'

export default {
  'storage.import.beatmap_paused': 'プレイ中のため、譜面のインポートを一時停止しています…',
  'storage.import.skin_paused': 'プレイ中のため、スキンのインポートを一時停止しています…',
  'storage.import.nothing_found': 'インポートできる譜面が見つかりませんでした',
  'storage.import.beatmap_initialising': '譜面のインポートを準備中…',
  'storage.import.beatmap_progress': '譜面をインポート中：{completed}/{total} 完了',
  'storage.import.skin_initialising': 'スキンのインポートを準備中…',
  'storage.import.skin_progress': 'スキンをインポート中：{completed}/{total} 完了',
  'storage.import.failed': 'インポートに失敗しました',
  'storage.import.beatmap_imported_one': 'インポート完了：{name}',
  'storage.import.beatmap_imported_many': 'インポート完了：{count} 件の譜面セット',
  'storage.import.click_to_view': '（クリックで表示）',
  'storage.import.complete_with_failures': 'インポート完了（{count} 件失敗）',
  'storage.import.imported_partial': '{total} 件中 {count} 件をインポートしました',
  'storage.import.bad_files_one': '{count} 個のファイルをインポートできませんでした（読み取れない、有効な .osz ではない、または解析できる難易度がありません）',
  'storage.import.bad_files_other': '{count} 個のファイルをインポートできませんでした（読み取れない、有効な .osz ではない、または解析できる難易度がありません）',

  'storage.skin.read_failed': 'スキンを読み込めませんでした（{name}）：ファイルを読み取れません（選択後に移動または変更された可能性があります）',
  'storage.skin.load_failed': 'スキンを読み込めませんでした（{name}）：{reason}',
  'storage.skin.imported_one': 'スキン「{name}」をインポートしました',
  'storage.skin.imported_many': '{count} 個のスキンをインポートしました',
  'storage.skin.click_to_use_named': '。クリックで「{name}」を使用',
  'storage.skin.now_using': '。現在のスキンに切り替えました',

  'storage.reimport.duplicate': '{filename}：ライブラリにある譜面セットと内容がまったく同じため、スキップしました。スコアには影響しません。',

  'storage.failure.quota': '保存容量が足りず、データを保存できませんでした。選曲画面で不要な譜面セットを選び、下部の「オプション」から「譜面セットを丸ごと削除」を選んで、もう一度お試しください。',
  'storage.failure.read_write': 'ローカルデータの読み書き中にエラーが発生しました。先ほどのデータは保存または読み込みできていない可能性があります。ページを更新してもう一度お試しください。',
  'storage.failure.unavailable': 'ブラウザがこのサイトによるローカルストレージの使用を許可していないため、譜面・スコア・設定を保存できません。ブラウザの設定でこのサイトのデータ保存を許可してから、ページを更新してください。',
  'storage.failure.unknown': 'ローカルストレージで分類できないエラーが発生しました。先ほどのデータは保存されていない可能性があります。ページを更新してもう一度お試しください。',
} satisfies TranslationTable
