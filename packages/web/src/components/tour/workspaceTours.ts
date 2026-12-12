import type { Tour } from './tourCore';

export const WORKSPACE_TOURS: Record<string, Tour> = {
  'campaign-studio': {
    id: 'campaign-studio', page: 'campaign-studio', scope: 'campaign-studio', title: 'Plan a content campaign', minutes: 1,
    summary: 'Set a goal, choose channels, and review the cost before creating drafts.',
    done: ['Describe your offer and audience', 'Choose a daily total or a total per channel', 'Approve the estimate, then review drafts before publishing'],
    steps: [
      { id: 'brief', target: '[data-tour="campaign-steps"]', title: 'Three small steps', body: 'Start with the brief, choose your posting plan, then review. You can go back without losing your answers.' },
      { id: 'goal', target: '[data-tour="campaign-brief"]', optional: true, title: 'Tell us what matters', body: 'Describe the offer, audience, and result you want. Saved company facts and preferences help shape each post.' },
      { id: 'volume', target: '[data-tour="campaign-summary"]', title: 'Check the total', body: 'Daily total spreads posts across your selected channels. Per channel creates that number on every selected channel, every day.' },
      { id: 'review', target: '[data-tour="campaign-work"]', title: 'Generation needs your approval', body: 'Review the credit estimate before starting. Completed posts stay as drafts. Pause preserves your work; resume finishes the remaining posts.' },
    ],
  },
  'brand-memory': {
    id: 'brand-memory', page: 'memory', scope: 'memory', title: 'Teach your AI', minutes: 1,
    summary: 'Keep company facts, preferences, and visual references in the right place.',
    done: ['Save accurate company information', 'Edit or delete learned preferences', 'Save image styles and named characters'],
    steps: [
      { id: 'tabs', target: '[data-tour="memory-tabs"]', title: 'Three kinds of memory', body: 'Company & brand holds business facts. Preferences holds what you like. Images holds visual references and characters.' },
      { id: 'company', title: 'Start with your company', body: 'Add your products, audience, voice, and verified claims. You can enter details yourself or generate a draft to review.' },
      { id: 'preferences', target: '[data-tour="memory-tab-preferences"]', waitFor: 'memory-tab:preferences', doText: 'Try it: open Preferences', title: 'You control what is remembered', body: 'Edit a preference, choose whether it applies to text, images, videos, or all tasks, and save. Delete anything that is wrong.' },
      { id: 'images', target: '[data-tour="memory-tab-images"]', waitFor: 'memory-tab:images', doText: 'Try it: open Images', title: 'Keep visual references separate', body: 'Save image styles or a named character. Use @name in a campaign or video brief to reuse that character.' },
    ],
  },
};
