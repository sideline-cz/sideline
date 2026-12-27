// The `/menu` flows: what the menu shows, and that every step hands the right input to the
// existing command handlers and RPCs.

import { DiscordREST } from 'dfx/DiscordREST';
import { Interaction, ModalSubmitData } from 'dfx/Interactions/index';
import * as DiscordTypes from 'dfx/types';
import { Effect, Layer, Option } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import { menuHandler } from '~/commands/menu/handler.js';
import { MenuComponentHandler, MenuModalHandler } from '~/interactions/menu.js';
import { buildMenuHome, buildMenuSection } from '~/rest/menu/buildMenu.js';
import { SyncRpc } from '~/services/SyncRpc.js';

vi.mock('~/env.js', () => ({
  env: new Proxy({} as Record<string, unknown>, {
    get: (_target, prop: string) =>
      (
        ({
          NODE_ENV: 'test',
          APP_ENV: 'test',
          SERVER_URL: 'http://localhost:3000',
          WEB_URL: 'http://localhost:3000',
        }) as Record<string, string>
      )[prop],
  }),
}));

const GUILD = '222222222222222222';
const HERE = '555555555555555555';
const OTHER = '666666666666666666';
const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const TYPE_ID = '22222222-2222-4222-8222-222222222222';
const { InteractionCallbackTypes: Callback } = DiscordTypes;

const ALL = [
  'event:create',
  'event:edit',
  'event:cancel',
  'carpool:manage',
  'member:edit',
  'finance:manage_fees',
  'poll:manage',
  'team:manage',
];

const interactionWith = (data: Record<string, unknown>) =>
  ({
    id: '444444444444444444',
    application_id: '111111111111111111',
    token: 'token',
    version: 1,
    type: 3,
    guild_id: GUILD,
    channel_id: HERE,
    guild_locale: 'en-US',
    locale: 'cs',
    member: { user: { id: '333333333333333333', username: 'u' }, roles: [], permissions: '0' },
    message: { id: '777777777777777777', channel_id: HERE },
    data,
  }) as unknown as DiscordTypes.APIInteraction;

/** Runs one click (or modal submit) and returns the answer, plus every REST call it led to. */
const run = async (
  data: Record<string, unknown>,
  rpc: Record<string, (payload: any) => Effect.Effect<any, any>> = {},
  handler: unknown = MenuComponentHandler,
) => {
  const rest: Array<{ method: string; args: Array<any> }> = [];
  const record = (service: 'rest' | 'rpc') =>
    new Proxy({} as any, {
      get: (_target, method: string) =>
        service === 'rpc'
          ? (rpc[method] ?? (() => Effect.die(new Error(`unexpected RPC ${method}`))))
          : (...args: Array<any>) => {
              rest.push({ method, args });
              return Effect.succeed({ id: '888888888888888888' });
            },
    });
  const interaction = interactionWith(data);
  const response: any = await Effect.runPromise(
    (handler as Effect.Effect<unknown, never, any>).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.succeed(Interaction, interaction),
          Layer.succeed(ModalSubmitData, data as any),
          Layer.succeed(DiscordREST, record('rest')),
          Layer.succeed(SyncRpc, record('rpc')),
        ),
      ),
    ) as Effect.Effect<unknown>,
  );
  await vi.waitFor(() => {
    if (![Callback.DEFERRED_UPDATE_MESSAGE, 5].includes(response.type)) return;
    expect(rest.some((c) => c.method === 'updateOriginalWebhookMessage')).toBe(true);
  });
  const reply = rest.find((c) => c.method === 'updateOriginalWebhookMessage')?.args[2].payload;
  return { response, reply, rest };
};

const fields = (custom_id: string, values: Record<string, string>) => ({
  custom_id,
  components: Object.entries(values).map(([id, value]) => ({
    type: 1,
    components: [{ type: 4, custom_id: id, value }],
  })),
});

const buttonsOf = (view: any): Array<{ custom_id: string; label: string }> =>
  view.components.flatMap((row: any) => row.components);

const event = {
  event_id: EVENT_ID,
  title: 'Training',
  start_at: '2099-07-07 18:00',
  end_at: Option.none(),
  location: Option.some('Letná'),
  description: Option.none(),
  all_day: false,
};

describe('menu screens', () => {
  const sections = ['events', 'activity', 'money', 'team', 'settings', 'account'] as const;

  it('stays inside the Discord limits for an admin, in both languages', () => {
    for (const locale of ['en', 'cs'] as const) {
      const views = [
        buildMenuHome(locale),
        ...sections.map((s) => buildMenuSection(s, ALL, locale)),
      ];
      for (const view of views) {
        const buttons = buttonsOf(view);
        expect(view.components.length).toBeLessThanOrEqual(5);
        expect(new Set(buttons.map((b) => b.custom_id)).size).toBe(buttons.length);
        for (const b of buttons) expect(b.label.length).toBeLessThanOrEqual(80);
      }
    }
  });

  it('hides what the caller may not do', () => {
    const ids = (permissions: Array<string>) =>
      buttonsOf(buildMenuSection('events', permissions, 'en')).map((b) => b.custom_id);
    expect(ids([])).toEqual(['menu-do:event-list', 'menu-nav:home']);
    expect(ids(['event:edit'])).toContain('menu-do:event-edit');
    expect(ids(['event:edit'])).not.toContain('menu-do:event-cancel');
  });

  it('shows the member actions when the permission lookup fails', async () => {
    const { reply } = await run({ custom_id: 'menu-nav:events' });
    expect(buttonsOf(reply).map((b) => b.custom_id)).toEqual([
      'menu-do:event-list',
      'menu-nav:home',
    ]);
  });

  it('uses is_admin when the server does not send permissions yet', async () => {
    const { reply } = await run(
      { custom_id: 'menu-nav:events' },
      { 'Guild/CheckTeamAdmin': () => Effect.succeed({ team_id: Option.none(), is_admin: true }) },
    );
    expect(buttonsOf(reply).map((b) => b.custom_id)).toContain('menu-do:event-cancel');
  });

  it('opens a new private menu from the public button', async () => {
    const { response } = await run({ custom_id: 'menu-open' });
    expect(response.type).toBe(Callback.CHANNEL_MESSAGE_WITH_SOURCE);
    expect(response.data.flags).toBe(DiscordTypes.MessageFlags.Ephemeral);
  });
});

describe('menu flows', () => {
  const pickChannel = (action: string, permissions: string) => ({
    custom_id: `menu-channel:${action}`,
    values: [OTHER],
    resolved: { channels: { [OTHER]: { id: OTHER, type: 0, permissions } } },
  });

  it('refuses a channel where the caller cannot write', async () => {
    const view = String(DiscordTypes.Permissions.ViewChannel);
    const { response, rest } = await run(pickChannel('carpool', view));
    expect(response.type).toBe(Callback.UPDATE_MESSAGE);
    expect(response.data.embeds[0].description).toContain('nemůžeš psát');
    expect(rest).toEqual([]);
    const unresolved = await run({ custom_id: 'menu-channel:carpool', values: [OTHER] });
    expect(unresolved.response.data.embeds[0].description).toContain('nemůžeš psát');
  });

  it('accepts a channel where the caller can write', async () => {
    const write = String(
      DiscordTypes.Permissions.ViewChannel | DiscordTypes.Permissions.SendMessages | 1n,
    );
    const { response } = await run(pickChannel('poll', write));
    expect(buttonsOf(response.data).map((b) => b.custom_id)).toEqual([
      `menu-poll:${OTHER}:0`,
      `menu-poll:${OTHER}:1`,
      'menu-nav:team',
    ]);
  });

  it('sends the poll form to the picked channel, one option per line', async () => {
    const createPoll = vi.fn((_: any) => Effect.fail({ _tag: 'PollForbidden' }));
    await run(
      fields(`menu-poll-form:${OTHER}:1`, { question: 'When?', options: 'Mon; early\n\n Tue ' }),
      { 'Poll/CreatePoll': createPoll },
      MenuModalHandler,
    );
    expect(createPoll.mock.calls[0]?.[0]).toMatchObject({
      discord_channel_id: OTHER,
      question: 'When?',
      options_raw: 'Mon, early;Tue',
      multiple: true,
    });
  });

  it('asks for the training type of a training only', async () => {
    const pick = (kind: string) =>
      run(
        { custom_id: 'menu-pick:event-create', values: [`${TYPE_ID}:${kind}`] },
        { 'Event/GetTrainingTypesByGuild': () => Effect.succeed([]) },
      );
    const training = await pick('training');
    expect(training.reply.components[0].components[0].custom_id).toBe(`menu-training:${TYPE_ID}`);
    const match = await pick('match');
    expect(match.response.data.custom_id).toBe(`event-create:${TYPE_ID}:`);
    const other = await run({ custom_id: `menu-training:${TYPE_ID}`, values: ['none'] });
    expect(other.response.data.custom_id).toBe(`event-create:${TYPE_ID}:`);
  });

  it('checks the minutes before it logs an activity', async () => {
    const log = vi.fn((_: any) => Effect.fail({ _tag: 'ActivityMemberNotFound' }));
    const submit = (duration: string) =>
      run(
        fields(`menu-log:${TYPE_ID}`, { duration, note: 'Hills', date: '' }),
        { 'Activity/LogActivity': log },
        MenuModalHandler,
      );
    for (const bad of ['0', '1441', '1.5', 'abc']) {
      expect((await submit(bad)).response.data.content).toContain('1440');
    }
    expect(log).not.toHaveBeenCalled();
    await submit('45');
    expect(log.mock.calls[0]?.[0]).toMatchObject({
      activity_type: TYPE_ID,
      duration_minutes: Option.some(45),
      note: Option.some('Hills'),
      logged_at_date: Option.none(),
    });
  });

  it('prefills the edit form and leaves out a description that does not fit', async () => {
    const open = (description: string) =>
      run(
        { custom_id: 'menu-pick:event-edit', values: [EVENT_ID] },
        {
          'Event/GetManageableEvents': () =>
            Effect.succeed([{ ...event, description: Option.some(description) }]),
        },
      );
    const short = (await open('Bring water')).response;
    expect(short.type).toBe(Callback.MODAL);
    expect(short.data.custom_id).toBe(`menu-edit:${EVENT_ID}`);
    expect(buttonsOf(short.data).map((c: any) => c.value)).toEqual([
      'Training',
      '2099-07-07 18:00',
      undefined,
      'Letná',
      'Bring water',
    ]);
    expect((await open('x'.repeat(4001))).response.data.components).toHaveLength(4);
  });

  it('tells an emptied description from a missing one', async () => {
    const save = vi.fn((_: any) => Effect.succeed({ title: 'Training' }));
    const base = { event_title: 'Training', event_start: '2099-07-07 18:00', event_end: '' };
    const submit = (extra: Record<string, string>) =>
      run(
        fields(`menu-edit:${EVENT_ID}`, { ...base, ...extra }),
        { 'Event/UpdateEvent': save },
        MenuModalHandler,
      );
    const { reply } = await submit({});
    await submit({ event_description: '' });
    expect(reply.content).toBe('✅ Událost upravena: Training');
    expect(save.mock.calls[0]?.[0].description).toEqual(Option.none());
    expect(save.mock.calls[1]?.[0].description).toEqual(Option.some(Option.none()));
  });

  it('cancels only after the confirm button', async () => {
    const cancel = vi.fn((_: any) => Effect.succeed({ title: 'Training' }));
    const rpc = {
      'Event/GetManageableEvents': () => Effect.succeed([event]),
      'Event/CancelEvent': cancel,
    };
    const asked = await run({ custom_id: 'menu-pick:event-cancel', values: [EVENT_ID] }, rpc);
    expect(buttonsOf(asked.reply)[0]?.custom_id).toBe(`menu-cancel:${EVENT_ID}`);
    expect(cancel).not.toHaveBeenCalled();
    const done = await run({ custom_id: `menu-cancel:${EVENT_ID}` }, rpc);
    expect(cancel).toHaveBeenCalledOnce();
    expect(done.reply.embeds[0].description).toContain('Training');
  });

  it('/menu posts a public message in the server language only for a team admin', async () => {
    const menu = (rpc: Parameters<typeof run>[1]) => run({}, rpc, menuHandler);
    const check = (is_admin: boolean) => ({
      'Guild/CheckTeamAdmin': () => Effect.succeed({ team_id: Option.none(), is_admin }),
    });
    const { data } = (await menu(check(true))).response;
    expect(data.flags).toBeUndefined();
    expect(buttonsOf(data)).toMatchObject([{ custom_id: 'menu-open', label: 'Open menu' }]);
    expect(data.embeds[0].description).toContain('My upcoming events');
    expect(data.embeds[0].description).not.toContain('Create an event');

    // A member, and an admin whose lookup failed: the private menu.
    for (const rpc of [check(false), {}]) {
      const { response } = await menu(rpc);
      expect(response.data.flags).toBe(DiscordTypes.MessageFlags.Ephemeral);
      expect(buttonsOf(response.data)[0]?.custom_id).toBe('menu-nav:events');
    }
  });

  const settings = {
    show_attendee_list: true,
    rsvp_dms_training: true,
    rsvp_dms_tournament: false,
    rsvp_dms_other: true,
    personal_channels_split: false,
    personal_channels_available: true,
    locale: 'cs',
    name: Option.some('Jana Nováková'),
    birth_date: Option.some('2000-02-03'),
    gender: Option.some('female'),
    jersey_number: Option.none(),
  };

  it('shows the event settings, and each button sets the opposite value', async () => {
    const { reply } = await run(
      { custom_id: 'menu-do:settings-events' },
      { 'Settings/GetMySettings': () => Effect.succeed(settings) },
    );
    expect(buttonsOf(reply).map((b) => b.custom_id)).toEqual([
      'menu-set:split:1',
      'menu-set:dm-training:0',
      'menu-set:dm-tournament:1',
      'menu-set:dm-other:0',
      'menu-set:attendees:0',
      'menu-nav:settings',
    ]);
    const noChannels = await run(
      { custom_id: 'menu-do:settings-events' },
      {
        'Settings/GetMySettings': () =>
          Effect.succeed({ ...settings, personal_channels_available: false }),
      },
    );
    expect(buttonsOf(noChannels.reply)[0]?.custom_id).toBe('menu-set:dm-training:0');
    const hint = 'nepoužívá osobní kanály';
    expect(JSON.stringify(noChannels.reply)).toContain(hint);
    expect(JSON.stringify(reply)).not.toContain(hint);
  });

  it('saves only the setting that was clicked', async () => {
    const save = vi.fn((_: any) => Effect.succeed({ ...settings, rsvp_dms_tournament: true }));
    const rpc = { 'Settings/UpdateMySettings': save };
    const { reply } = await run({ custom_id: 'menu-set:dm-tournament:1' }, rpc);
    expect(save.mock.calls[0]?.[0]).toEqual({
      guild_id: GUILD,
      discord_user_id: '333333333333333333',
      rsvp_dms_tournament: true,
    });
    expect(buttonsOf(reply).map((b) => b.custom_id)).toContain('menu-set:dm-tournament:0');
    await run({ custom_id: 'menu-set:locale:en' }, rpc);
    expect(save.mock.calls[1]?.[0]).toMatchObject({ locale: 'en' });
  });

  it('rebuilds the event channels only after the confirm button', async () => {
    const save = vi.fn((_: any) => Effect.succeed({ ...settings, personal_channels_split: true }));
    const rpc = { 'Settings/UpdateMySettings': save };
    const { response } = await run({ custom_id: 'menu-set:split:1' }, rpc);
    expect(save).not.toHaveBeenCalled();
    const confirm = buttonsOf(response.data)[0]?.custom_id;
    expect(confirm).toBe('menu-set:split-ok:1');
    await run({ custom_id: confirm }, rpc);
    expect(save.mock.calls[0]?.[0]).toMatchObject({ personal_channels_split: true });
  });

  it('makes a new calendar address only when asked', async () => {
    const link = vi.fn((_: any) => Effect.succeed({ url: 'webcal://x/ical/t' }));
    const rpc = { 'Settings/GetMyCalendarLink': link };
    const { reply } = await run({ custom_id: 'menu-do:settings-calendar' }, rpc);
    expect(reply.embeds[0].description).toContain('webcal://x/ical/t');
    await run({ custom_id: 'menu-set:calendar:renew' }, rpc);
    expect(link.mock.calls.map(([p]) => p.renew)).toEqual([false, true]);
  });

  it('fills in the profile form, and opens it empty when the lookup fails', async () => {
    const form = async (rpc: Parameters<typeof run>[1]) => {
      const { response } = await run({ custom_id: 'menu-do:profile' }, rpc);
      expect(response.type).toBe(Callback.MODAL);
      const [name, birth, jersey, gender] = response.data.components;
      return {
        texts: [name, birth, jersey].map((row: any) => row.components[0].value),
        gender: gender.component.options.find((o: any) => o.default)?.value,
      };
    };
    expect(await form({ 'Settings/GetMySettings': () => Effect.succeed(settings) })).toEqual({
      texts: ['Jana Nováková', '2000-02-03', undefined],
      gender: 'female',
    });
    expect(await form({})).toEqual({
      texts: [undefined, undefined, undefined],
      gender: undefined,
    });
  });

  it('shows an error, never a hanging reply, when the server fails', async () => {
    const { reply } = await run({ custom_id: 'menu-do:event-cancel' });
    expect(reply.embeds[0].description).toContain('Něco se nepovedlo');
  });
});
