import type { State } from '../store'
import type { IChatState } from './chat'

/* Test UI → AI agent → "Fill the AI agent with a sample conversation": a canned conversation for
   design review, shown in place of the real one and never written to it (the chat slice is
   persisted). While it shows, the chat model asks the agent service for nothing. The text is
   plain English, like the agent's own replies, which are not translated either. */
/* Test UI → AI agent: show the chat without the licence, for design review (useChatEnabled). Only while Test UI
   is on, like the other test settings, so "Disable Test UI" hides it again. */
export const selectChatPreview = (state: State): boolean => !!state?.ui?.testUI && !!state.ui.chatPreview

export const selectChatSample = (state: State): boolean => selectChatPreview(state) && !!state.ui.chatSample

const inHours = (hours: number) => new Date(Date.now() + hours * 3600 * 1000).toISOString()
const hoursAgo = (hours: number) => inHours(-hours)

export const CHAT_SAMPLE: IChatState = {
  conversationId: 'sample',
  turnId: '',
  title: 'Which of my devices are offline?',
  ownerId: '',
  conversations: [
    { id: 'sample', title: 'Which of my devices are offline?', createdAt: hoursAgo(1), updatedAt: hoursAgo(0) },
    { id: 'sample-share', title: 'Share office-nas with Sam', createdAt: hoursAgo(26), updatedAt: hoursAgo(25) },
    {
      id: 'sample-exit',
      title: 'Route my laptop through the office exit',
      createdAt: hoursAgo(80),
      updatedAt: hoursAgo(79),
    },
  ],
  usage: {
    session: { limitUsd: 5, spentUsd: 3.7, remainingUsd: 1.3, resetsAt: inHours(2), unlimited: false },
    weekly: { limitUsd: 25, spentUsd: 9, remainingUsd: 16, resetsAt: inHours(96), unlimited: false },
  },
  messages: [
    { role: 'user', text: 'Which of my devices are offline?' },
    {
      role: 'assistant',
      toolCalls: [
        {
          id: 'sample-list',
          name: 'list_devices',
          input: { state: 'offline' },
          status: 'done',
          result: '2 of 14 devices are offline: garage-camera (Home), kitchen-display (Home)',
        },
      ],
      text: [
        'Two of your 14 devices are offline right now:',
        '',
        '- **garage-camera**, since 6:40 this morning',
        '- **kitchen-display**, since 11:15 last night',
        '',
        '| Device | Last seen | Network |',
        '| --- | --- | --- |',
        '| garage-camera | Today, 6:40 am | Home |',
        '| kitchen-display | Yesterday, 11:15 pm | Home |',
        '',
        'Both are on your **Home** network. If a device stays offline, check that it has power and a connection. ' +
          'The [Remote.It docs](https://docs.remote.it) have more help.',
      ].join('\n'),
    },
    { role: 'user', text: 'Open a terminal on office-nas' },
    {
      role: 'assistant',
      interrupted: true,
      toolCalls: [
        {
          id: 'sample-device',
          name: 'get_device',
          input: { device: 'office-nas' },
          status: 'done',
          result: 'office-nas: online, agent 5.3.1, services: Web admin (port 5000), SMB (port 445)',
        },
        {
          id: 'sample-terminal',
          name: 'open_terminal',
          input: { device: 'office-nas' },
          status: 'error',
          result: 'office-nas has no SSH service',
        },
      ],
      text: [
        "I couldn't open a terminal on **office-nas**. It has no `SSH` service yet. To add one:",
        '',
        '1. Open **office-nas** in Devices.',
        '2. Choose **Add service**, then pick `SSH` on port `22`.',
        '3. Come back here and ask again.',
        '',
        'Once the service is there, you can also reach it from your own terminal:',
        '',
        '```',
        'ssh admin@office-nas.on.remote.it',
        '```',
      ].join('\n'),
    },
    {
      role: 'user',
      text:
        'The kitchen display froze again after last night’s update and the screen is stuck on the loading page. ' +
        'Can you restart the agent on the kitchen display, wait until it is back online, and then tell me which ' +
        'version it is running and whether anything else on the Home network went offline at the same time?',
    },
    {
      role: 'assistant',
      toolCalls: [
        {
          id: 'sample-kitchen',
          name: 'get_device',
          input: { device: 'kitchen-display' },
          status: 'done',
          result: 'kitchen-display: offline since 11:15 pm, agent 5.3.0, network Home',
        },
        { id: 'sample-restart', name: 'restart_agent', input: { device: 'kitchen-display' }, status: 'running' },
      ],
      text: 'Restarting the agent on **kitchen-display** changes the device, so I need your approval first.',
    },
  ],
  streaming: true,
  pendingConfirmation: {
    toolUseId: 'sample-restart',
    toolName: 'restart_agent',
    input: { device: 'kitchen-display' },
  },
  error: 'The agent on garage-camera didn’t answer. Check that the device has power, then try again.',
  health: 'ok',
}

export const selectChatView = (state: State): IChatState => (selectChatSample(state) ? CHAT_SAMPLE : state.chat)
