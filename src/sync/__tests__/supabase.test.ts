import type { Mutation } from '../types';

const mockCreateClient = jest.fn();

jest.mock('@supabase/supabase-js', () => ({
  createClient: mockCreateClient,
}));
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: { getItem: jest.fn(), setItem: jest.fn(), removeItem: jest.fn() },
}));

type Result = { data?: unknown; error?: unknown };

function query(result: Result = { data: null, error: null }) {
  const value: Record<string, jest.Mock> & { then?: Promise<Result>['then'] } = {};
  for (const method of ['select', 'eq', 'gt', 'order', 'limit', 'update', 'upsert', 'delete', 'in']) {
    value[method] = jest.fn(() => value);
  }
  value.maybeSingle = jest.fn().mockResolvedValue(result);
  value.then = (resolve, reject) => Promise.resolve(result).then(resolve, reject);
  return value;
}

function client(overrides: Record<string, unknown> = {}) {
  return {
    auth: {
      getSession: jest.fn().mockResolvedValue({ data: { session: null } }),
      signUp: jest.fn().mockResolvedValue({ data: { session: null }, error: null }),
      resend: jest.fn().mockResolvedValue({ error: null }),
      resetPasswordForEmail: jest.fn().mockResolvedValue({ data: {}, error: null }),
      signInWithPassword: jest.fn().mockResolvedValue({ error: null }),
      signOut: jest.fn().mockResolvedValue({ error: null }),
    },
    from: jest.fn(() => query()),
    rpc: jest.fn().mockResolvedValue({ data: 'outing-1', error: null }),
    channel: jest.fn(),
    removeChannel: jest.fn(),
    ...overrides,
  };
}

function load(configured = true): typeof import('../supabase') {
  jest.resetModules();
  process.env.EXPO_PUBLIC_SUPABASE_URL = configured ? 'https://example.supabase.co' : '';
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = configured ? 'anon' : '';
  return require('../supabase') as typeof import('../supabase');
}

beforeEach(() => {
  jest.clearAllMocks();
});

afterAll(() => {
  delete process.env.EXPO_PUBLIC_SUPABASE_URL;
  delete process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
});

describe('Supabase client and authentication helpers', () => {
  it('stays local-only without both configuration values', async () => {
    const api = await load(false);
    expect(api.isSupabaseConfigured()).toBe(false);
    expect(api.getSupabase()).toBeNull();
    await expect(api.currentUserId()).resolves.toBeNull();
    await expect(api.requireUserId()).rejects.toThrow('Sign in');
    await expect(api.signUpWithPassword('a@b.com', 'password')).rejects.toThrow('no server');
    await expect(api.resendConfirmation('a@b.com')).rejects.toThrow('no server');
    await expect(api.signInWithPassword('a@b.com', 'password')).rejects.toThrow('no server');
    await expect(api.signOut()).resolves.toBeUndefined();
  });

  it('constructs and caches the configured client with native auth storage', async () => {
    const fake = client();
    mockCreateClient.mockReturnValue(fake as never);
    const api = await load();

    expect(api.isSupabaseConfigured()).toBe(true);
    expect(api.getSupabase()).toBe(fake);
    expect(api.getSupabase()).toBe(fake);
    expect(mockCreateClient).toHaveBeenCalledTimes(1);
    expect(mockCreateClient).toHaveBeenCalledWith(
      'https://example.supabase.co',
      'anon',
      expect.objectContaining({ auth: expect.objectContaining({ persistSession: true, detectSessionInUrl: false }) }),
    );
  });

  it('reads identity from the stored session and refuses absent identity', async () => {
    const fake = client();
    mockCreateClient.mockReturnValue(fake as never);
    const api = await load();
    fake.auth.getSession.mockResolvedValueOnce({ data: { session: { user: { id: 'user-1' } } } });
    await expect(api.currentUserId()).resolves.toBe('user-1');
    fake.auth.getSession.mockResolvedValueOnce({ data: { session: null } });
    await expect(api.requireUserId()).rejects.toThrow('Sign in');
  });

  it('signs up, confirms, signs in, resends, and signs out with normalized addresses', async () => {
    const fake = client();
    mockCreateClient.mockReturnValue(fake as never);
    const api = await load();

    await expect(api.signUpWithPassword(' TEST@Example.COM ', 'long-password')).resolves.toEqual({
      needsConfirmation: true,
    });
    fake.auth.signUp.mockResolvedValueOnce({ data: { session: { user: { id: 'u' } } }, error: null });
    await expect(api.signUpWithPassword('a@b.com', 'long-password')).resolves.toEqual({ needsConfirmation: false });
    // No redirect: the email's own link goes to the confirmation page on the site.
    expect(fake.auth.signUp).toHaveBeenCalledWith({ email: 'test@example.com', password: 'long-password' });

    await api.resendConfirmation(' TEST@Example.COM ');
    await api.signInWithPassword(' TEST@Example.COM ', 'long-password');
    await api.signOut();
    expect(fake.auth.resend).toHaveBeenCalledWith({ type: 'signup', email: 'test@example.com' });
    expect(fake.auth.signInWithPassword).toHaveBeenCalledWith({ email: 'test@example.com', password: 'long-password' });
    expect(fake.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it.each([
    ['sign up', 'signUp'],
    ['resend', 'resend'],
    ['sign in', 'signInWithPassword'],
  ])('maps a %s server error', async (_label, method) => {
    const fake = client();
    fake.auth[method as keyof typeof fake.auth].mockResolvedValueOnce({
      data: { session: null },
      error: { message: 'Invalid login credentials' },
    });
    mockCreateClient.mockReturnValue(fake as never);
    const api = await load();
    const call =
      method === 'signUp'
        ? api.signUpWithPassword('a@b.com', 'password')
        : method === 'resend'
          ? api.resendConfirmation('a@b.com')
          : api.signInWithPassword('a@b.com', 'password');
    await expect(call).rejects.toThrow(/.+/);
  });
});

describe('asking for a password reset', () => {
  it('sends to the normalised address, with no redirect into the app', async () => {
    const fake = client();
    mockCreateClient.mockReturnValue(fake as never);
    const api = await load();
    await expect(api.requestPasswordReset(' Golfer@Example.COM ')).resolves.toBe('sent');
    expect(fake.auth.resetPasswordForEmail).toHaveBeenCalledWith('golfer@example.com');
  });

  it.each([
    ['an address with no account', { code: 'user_not_found', message: 'User not found' }, 'sent'],
    ['the per-address wait', { code: 'over_email_send_rate_limit', message: 'For security purposes, you can only request this after 42 seconds.' }, 'held-back'],
    ['the hourly cap', { code: 'over_email_send_rate_limit', message: 'email rate limit exceeded' }, 'held-back'],
    ['no signal', { name: 'AuthRetryableFetchError', message: 'Network request failed' }, 'no-signal'],
    ['any other refusal', { code: 'over_request_rate_limit', message: 'Request rate limit reached' }, 'failed'],
  ])('reads %s', async (_label, error, result) => {
    const fake = client();
    fake.auth.resetPasswordForEmail.mockResolvedValueOnce({ data: null, error });
    mockCreateClient.mockReturnValue(fake as never);
    const api = await load();
    await expect(api.requestPasswordReset('golfer@example.com')).resolves.toBe(result);
  });

  it('reads a fetch that threw as no signal', async () => {
    const fake = client();
    fake.auth.resetPasswordForEmail.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    mockCreateClient.mockReturnValue(fake as never);
    const api = await load();
    await expect(api.requestPasswordReset('golfer@example.com')).resolves.toBe('no-signal');
  });

  it('fails without a server configured', async () => {
    const api = await load(false);
    await expect(api.requestPasswordReset('golfer@example.com')).resolves.toBe('failed');
  });
});

describe('whether the account is gone (#486)', () => {
  async function asking(getUser: jest.Mock) {
    mockCreateClient.mockReturnValue(client({ auth: { getUser } }) as never);
    return (await load()).accountGone();
  }

  it("is true only on the auth server's answer for a missing user", async () => {
    await expect(asking(jest.fn().mockResolvedValue({ data: { user: null }, error: { code: 'user_not_found', status: 403 } }))).resolves.toBe(true);
  });

  it.each([
    ['the account is there', { data: { user: { id: 'u1' } }, error: null }],
    ['no signal', { data: { user: null }, error: { name: 'AuthRetryableFetchError', status: 0 } }],
    ['nobody is signed in', { data: { user: null }, error: { name: 'AuthSessionMissingError', status: 400 } }],
    ['the token is refused', { data: { user: null }, error: { code: 'bad_jwt', status: 403 } }],
  ])('is false when %s', async (_name, answer) => {
    await expect(asking(jest.fn().mockResolvedValue(answer))).resolves.toBe(false);
  });

  it('is false when asking throws, or with no server configured', async () => {
    await expect(asking(jest.fn().mockRejectedValue(new TypeError('Network request failed')))).resolves.toBe(false);
    await expect((await load(false)).accountGone()).resolves.toBe(false);
  });
});

describe('deleting the account', () => {
  const answer = (outcome: unknown) => ({
    data: null,
    error: { name: 'FunctionsHttpError', context: { json: async () => ({ outcome }) } },
  });

  async function deleting(result: unknown) {
    const invoke = jest.fn().mockResolvedValue(result);
    mockCreateClient.mockReturnValue(client({ functions: { invoke } }) as never);
    const api = await load();
    return { invoke, call: api.deleteAccount('hunter22') };
  }

  it('sends only the password, and resolves when the function says deleted', async () => {
    const { invoke, call } = await deleting({ data: { outcome: 'deleted' }, error: null });
    await expect(call).resolves.toBeUndefined();
    expect(invoke).toHaveBeenCalledWith('delete-account', { body: { password: 'hunter22' } });
  });

  it.each([
    ['a wrong password', answer('wrong-password'), 'That password is not right'],
    ['a token the server refuses', answer('not-signed-in'), 'could not confirm your sign-in'],
    ['a server failure', answer('failed'), 'could not finish'],
    ['an outcome this build has never heard of', answer('new-outcome'), 'could not finish'],
    ['a server failure with no usable body', { data: null, error: { name: 'FunctionsHttpError', context: { json: async () => { throw new Error('html'); } } } }, 'could not finish'],
    ['a relay failure', { data: null, error: { name: 'FunctionsRelayError', context: {} } }, 'could not finish'],
    ['no signal', { data: null, error: { name: 'FunctionsFetchError', context: new TypeError('Network request failed') } }, 'needs signal'],
  ])('words %s for the person holding the phone', async (_label, result, message) => {
    const { call } = await deleting(result);
    await expect(call).rejects.toThrow(message);
  });

  it('makes no claim about the server when the reply never came, since the request may have got there', async () => {
    const { call } = await deleting({ data: null, error: { name: 'FunctionsFetchError', context: new TypeError('Network request failed') } });
    const message = await call.then(() => '', (error: Error) => error.message);
    expect(message).toContain('Nothing has changed on this phone');
    expect(message).not.toMatch(/on the server/);
  });

  it('never words a failure as if the account had gone', async () => {
    for (const result of [answer('wrong-password'), answer('failed')]) {
      const { call } = await deleting(result);
      await expect(call).rejects.toThrow(/Nothing has/);
    }
  });

  it('refuses without a server configured', async () => {
    const api = await load(false);
    await expect(api.deleteAccount('hunter22')).rejects.toThrow('no server');
  });
});

describe('outing sharing', () => {
  it('generates unambiguous six-character join codes', async () => {
    const api = await load(false);
    expect(api.makeJoinCode(() => 0)).toBe('AAAAAA');
    expect(api.makeJoinCode(() => 0.999999)).toBe('999999');
  });

  it('returns an existing code and enrolls the organiser', async () => {
    const read = query({ data: { join_code: 'ABC234' }, error: null });
    const member = query({ error: null });
    const fake = client({
      auth: { ...client().auth, getSession: jest.fn().mockResolvedValue({ data: { session: { user: { id: 'u1' } } } }) },
      from: jest.fn().mockReturnValueOnce(read).mockReturnValueOnce(member),
    });
    mockCreateClient.mockReturnValue(fake as never);
    const api = await load();

    await expect(api.hostOuting('outing-1')).resolves.toEqual({ outingId: 'outing-1', joinCode: 'ABC234' });
    expect(member.upsert).toHaveBeenCalledWith(
      { outing_id: 'outing-1', user_id: 'u1', role: 'organiser' },
      { onConflict: 'outing_id,user_id' },
    );
  });

  it('adds a new code before enrolling the organiser', async () => {
    const read = query({ data: { join_code: null }, error: null });
    const update = query({ error: null });
    const member = query({ error: null });
    const auth = { ...client().auth, getSession: jest.fn().mockResolvedValue({ data: { session: { user: { id: 'u1' } } } }) };
    const fake = client({ auth, from: jest.fn().mockReturnValueOnce(read).mockReturnValueOnce(update).mockReturnValueOnce(member) });
    mockCreateClient.mockReturnValue(fake as never);
    const api = await load();

    const hosted = await api.hostOuting('outing-1');
    expect(hosted.joinCode).toHaveLength(6);
    expect(update.update).toHaveBeenCalledWith({ join_code: hosted.joinCode });
  });

  it.each([
    [{ data: null, error: { message: 'read failed' } }, 'read failed'],
    [{ data: null, error: null }, 'not reached'],
  ])('rejects an unreadable or absent outing', async (result, message) => {
    const fake = client({
      auth: { ...client().auth, getSession: jest.fn().mockResolvedValue({ data: { session: { user: { id: 'u1' } } } }) },
      from: jest.fn(() => query(result)),
    });
    mockCreateClient.mockReturnValue(fake as never);
    const api = await load();
    await expect(api.hostOuting('missing')).rejects.toThrow(message);
  });

  it('surfaces code-update and membership failures', async () => {
    const auth = { ...client().auth, getSession: jest.fn().mockResolvedValue({ data: { session: { user: { id: 'u1' } } } }) };
    const updateFailure = client({
      auth,
      from: jest
        .fn()
        .mockReturnValueOnce(query({ data: { join_code: null }, error: null }))
        .mockReturnValueOnce(query({ error: { message: 'update failed' } })),
    });
    mockCreateClient.mockReturnValue(updateFailure as never);
    let api = await load();
    await expect(api.hostOuting('outing')).rejects.toThrow('update failed');

    const memberFailure = client({
      auth,
      from: jest
        .fn()
        .mockReturnValueOnce(query({ data: { join_code: 'CODE22' }, error: null }))
        .mockReturnValueOnce(query({ error: { message: 'member failed' } })),
    });
    mockCreateClient.mockReturnValue(memberFailure as never);
    api = await load();
    await expect(api.hostOuting('outing')).rejects.toThrow('member failed');
  });

  it('normalizes a join request and rejects RPC errors or missing outings', async () => {
    const auth = { ...client().auth, getSession: jest.fn().mockResolvedValue({ data: { session: { user: { id: 'u1' } } } }) };
    const fake = client({ auth });
    mockCreateClient.mockReturnValue(fake as never);
    const api = await load();
    await expect(api.joinOuting(' ab-c23 ', null, 'Jerry')).resolves.toEqual({ outingId: 'outing-1' });
    expect(fake.rpc).toHaveBeenCalledWith('join_outing', { code: 'AB-C23', as_player: null, display: 'Jerry' });

    fake.rpc.mockResolvedValueOnce({ data: null, error: { message: 'rpc failed' } });
    await expect(api.joinOuting('code', 'p1', null)).rejects.toThrow('rpc failed');
    fake.rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(api.joinOuting('code', 'p1', null)).rejects.toThrow('No outing');
  });
});

describe('SupabaseTransport', () => {
  const mutation: Mutation = {
    id: 'm1',
    kind: 'score',
    roundId: 'r1',
    outingId: 'o1',
    key: 'p1:0',
    value: 4,
    at: 10,
    deviceId: 'd1',
    authorId: 'u1',
  };

  it('pushes mutations idempotently and surfaces write errors', async () => {
    const write = query({ error: null });
    const fake = client({ from: jest.fn(() => write) });
    mockCreateClient.mockReturnValue(fake as never);
    const api = await load();
    const transport = new api.SupabaseTransport();
    await transport.push('o1', [mutation]);
    expect(write.upsert).toHaveBeenCalledWith(
      [expect.objectContaining({ id: 'm1', outing_id: 'o1', round_id: 'r1' })],
      { onConflict: 'outing_id,id', ignoreDuplicates: true },
    );

    write.then = (resolve, reject) => Promise.resolve({ error: new Error('write') }).then(resolve, reject);
    await expect(transport.push('o1', [mutation])).rejects.toThrow('write');
  });

  it('pulls mapped rows, advances or preserves the cursor, and surfaces errors', async () => {
    const row = {
      seq: 4,
      id: 'm1',
      outing_id: 'o1',
      round_id: null,
      kind: 'outing',
      key: 'name',
      value: 'Cup',
      at: 5,
      device_id: 'd1',
      author_id: null,
    };
    const read = query({ data: [row], error: null });
    const fake = client({ from: jest.fn(() => read) });
    mockCreateClient.mockReturnValue(fake as never);
    const api = await load();
    const transport = new api.SupabaseTransport();
    await expect(transport.pull('o1', null)).resolves.toEqual({
      mutations: [expect.objectContaining({ id: 'm1', at: 5, outingId: 'o1' })],
      cursor: '4',
    });
    expect(read.gt).toHaveBeenCalledWith('seq', 0);

    read.then = (resolve, reject) => Promise.resolve({ data: null, error: null }).then(resolve, reject);
    await expect(transport.pull('o1', '4')).resolves.toEqual({ mutations: [], cursor: '4' });
    read.then = (resolve, reject) => Promise.resolve({ error: new Error('read') }).then(resolve, reject);
    await expect(transport.pull('o1', '4')).rejects.toThrow('read');
  });

  it('subscribes, maps inserts, and removes the channel', async () => {
    let listener: ((message: { new: Record<string, unknown> }) => void) | undefined;
    const channel: { on: jest.Mock; subscribe: jest.Mock } = {
      on: jest.fn(),
      subscribe: jest.fn(),
    };
    channel.on.mockImplementation((_event, _filter, callback) => {
      listener = callback;
      return channel;
    });
    channel.subscribe.mockImplementation(() => channel);
    const fake = client({ channel: jest.fn(() => channel), removeChannel: jest.fn() });
    mockCreateClient.mockReturnValue(fake as never);
    const api = await load();
    const onChange = jest.fn();
    const unsubscribe = new api.SupabaseTransport().subscribe('o1', onChange);
    listener?.({
      new: {
        seq: 7,
        id: 'm',
        outing_id: 'o1',
        round_id: null,
        kind: 'outing',
        key: 'name',
        value: 'Cup',
        at: 1,
        device_id: 'd',
        author_id: null,
      },
    });
    expect(onChange).toHaveBeenCalledWith({ mutations: [expect.objectContaining({ id: 'm' })], cursor: '7' });
    unsubscribe();
    expect(fake.removeChannel).toHaveBeenCalledWith(channel);
  });

  it('fails transport operations and no-ops subscriptions without configuration', async () => {
    const api = await load(false);
    const transport = new api.SupabaseTransport();
    await expect(transport.push('o', [])).rejects.toThrow('offline');
    await expect(transport.pull('o', null)).rejects.toThrow('offline');
    expect(transport.subscribe('o', jest.fn())).toEqual(expect.any(Function));
  });
});
