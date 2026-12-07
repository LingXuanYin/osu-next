// Neta Studio / Cohub channel (`src/channel/neta*.ts`): texts that only exist when the game runs as a Cohub App.
// No official counterpart: English written here, zh / ja / ko translated here.

import { msg, registerTranslations } from '../core.ts'
import ja from '../locales/ja/neta.ts'
import ko from '../locales/ko/neta.ts'
import zh from '../locales/zh/neta.ts'

export const NetaStrings = {
  /** Error card when a world file could not be read. */
  readFailed: msg('neta.import.read_failed', 'Could not read {name} from the world'),
  /** Shown in Cohub's permission dialog when the game asks to read a world file. */
  readAccessReason: msg('neta.import.read_access_reason', 'Read the beatmap files in this world and import them into the local beatmap library (read only, nothing is uploaded).'),
  /** Amber notice after an Agent-written chart is imported. */
  agentImported: msg('neta.agent.imported', 'Agent chart ready: {title}'),
  /** Appended to the notice when clicking it opens the chart. */
  agentImportedOpen: msg('neta.agent.imported_open', 'click to open'),
  /** Notice while the Agent chat is running; clicking it opens the chat. */
  agentWorking: msg('neta.agent.working', 'The Agent is charting {title}. Click to watch the chat.'),
  /** The host cannot open the chat from here (standalone App page): no click action. */
  agentWorkingBackground: msg('neta.agent.working_background', 'The Agent is charting {title} in a chat in this world. The chart is imported here when it is done.'),
  /** Progress card while the audio is uploaded into the world (one request, no byte progress). */
  agentUploading: msg('neta.agent.uploading', 'Putting {name} ({size} MB) into the world...'),
  /** The Agent chat ended without a new chart in charts/. */
  agentNoChart: msg('neta.agent.no_chart', 'The Agent chat for {title} ended without a new chart. The chat in this world shows why.'),
  /** Starting the Agent failed (upload or prompt). */
  agentStartFailed: msg('neta.agent.start_failed', 'Could not start the Agent for {title}'),
  /** Audio could not be taken out of the stored beatmap for a rewrite. */
  agentNoAudio: msg('neta.agent.no_audio', 'This beatmap has no audio file to send to the Agent'),
  /** Shown in Cohub's permission dialog. */
  agentAuthorizeReason: msg(
    'neta.agent.authorize_reason',
    'Put the audio into this world and start an Agent chat that charts it with osu-chart-maker (uses your Cohub credits), then import the chart.',
  ),
  /** Song select difficulty menu entry and the now-playing button. */
  rewriteAction: msg('neta.agent.rewrite_action', 'Let the Agent rewrite this chart'),
  dialogTitleNew: msg('neta.dialog.title_new', 'Let the Agent chart this song?'),
  dialogTitleRewrite: msg('neta.dialog.title_rewrite', 'Let the Agent rewrite this chart?'),
  dialogBody: msg(
    'neta.dialog.body',
    'The audio goes into this world and an Agent chat writes the chart. It takes a few minutes and uses your Cohub credits; the chart is imported here when it is done.',
  ),
  dialogDifficulty: msg('neta.dialog.difficulty', 'Difficulty'),
  dialogInstruction: msg('neta.dialog.instruction', 'Anything the Agent should know (optional)'),
  dialogInstructionHintNew: msg('neta.dialog.instruction_hint_new', 'e.g. follow the vocals, more jumps in the chorus'),
  dialogInstructionHintRewrite: msg('neta.dialog.instruction_hint_rewrite', 'e.g. the intro is too dense, make the sliders follow the piano'),
  dialogSubmit: msg('neta.dialog.submit', 'Let the Agent chart it'),
  dialogSubmitRewrite: msg('neta.dialog.submit_rewrite', 'Let the Agent rewrite it'),
  dialogCancel: msg('neta.dialog.cancel', 'Cancel'),
}

registerTranslations({ zh, ja, ko })
