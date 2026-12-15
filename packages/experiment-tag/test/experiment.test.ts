import * as experimentCore from '@amplitude/experiment-core';
import { safeGlobal as maybeSafeGlobal } from '@amplitude/experiment-core';
import { ExperimentClient } from '@amplitude/experiment-js-client';
import { Base64 } from 'js-base64';
import { stringify } from 'ts-jest';

import { createMutateFlag, createRedirectFlag } from './util/create-flag';
import { createPageObject } from './util/create-page-object';
import { MockHttpClient } from './util/mock-http-client';
import { createMockGlobal, setupGlobalObservers } from './util/mocks';

import { DefaultWebExperimentClient } from 'src/experiment';
import * as antiFlickerUtils from 'src/util/anti-flicker';
import { DebugRecorder } from 'src/util/debug-recorder';
import * as uuid from 'src/util/uuid';

// Tests run in jsdom so safeGlobal is always defined.
const safeGlobal = maybeSafeGlobal as typeof globalThis;

let apiKey = 0;
const DEFAULT_PAGE_OBJECTS = {
  test: createPageObject('A', 'url_change', undefined, 'http://test.com'),
};
const DEFAULT_REDIRECT_SCOPE = { treatment: ['A'], control: ['A'] };
const DEFAULT_MUTATE_SCOPE = { metadata: { scope: ['A'] } };

const flushAsyncWork = async () => {
  for (let i = 0; i < 20; i++) {
    await Promise.resolve();
  }
};

// In-memory stand-in for createCookieStorage (document.cookie is not what
// these tests inspect).
const cookieStore: Record<string, any> = {};

const getCookieStore = () => cookieStore;
const clearCookieStore = () => {
  Object.keys(cookieStore).forEach((key) => delete cookieStore[key]);
};

jest.mock('src/util/cookie', () => {
  const actual = jest.requireActual('src/util/cookie');
  return {
    ...actual,
    createCookieStorage: jest.fn(() => ({
      get: jest.fn((key: string) => Promise.resolve(cookieStore[key])),
      set: jest.fn((key: string, value: any) => {
        cookieStore[key] = value;
        return Promise.resolve();
      }),
      remove: jest.fn((key: string) => {
        delete cookieStore[key];
        return Promise.resolve();
      }),
    })),
  };
});

jest.mock('src/util/messenger', () => {
  return {
    WindowMessenger: {
      setup: jest.fn(),
    },
  };
});

// Setup global observers
setupGlobalObservers();

// Alias to the shared mock utility
const newMockGlobal = createMockGlobal;

describe('initializeExperiment', () => {
  const mockGetGlobalScope = jest.spyOn(experimentCore, 'getGlobalScope');
  jest.spyOn(ExperimentClient.prototype, 'setUser');
  jest.spyOn(ExperimentClient.prototype, 'all');
  const mockExposure = jest.spyOn(ExperimentClient.prototype, 'exposure');
  // Add a spy for the exposureInternal method
  const mockExposureInternal = jest.spyOn(
    ExperimentClient.prototype as any,
    'exposureInternal',
  );
  jest.spyOn(uuid, 'UUID').mockReturnValue('mock');
  let mockGlobal;
  let antiFlickerSpy;

  beforeEach(() => {
    apiKey++;
    jest.clearAllMocks();
    jest.spyOn(experimentCore, 'isLocalStorageAvailable').mockReturnValue(true);

    // Clear cookie store
    clearCookieStore();

    // Create fresh mock global for each test
    mockGlobal = newMockGlobal();

    // Ensure the mock is properly set
    mockGetGlobalScope.mockReturnValue(mockGlobal);
    antiFlickerSpy = jest
      .spyOn(antiFlickerUtils, 'applyAntiFlickerCss')
      .mockImplementation(jest.fn());
  });

  test('should initialize experiment with empty user', async () => {
    await DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: JSON.stringify([]),
      pageObjects: JSON.stringify({}),
    }).start();
    expect(ExperimentClient.prototype.setUser).toHaveBeenCalledWith(
      expect.objectContaining({
        web_exp_id: 'mock',
        web_exp_id_v2: expect.any(String),
      }),
    );
    expect(mockGlobal.localStorage.setItem).toHaveBeenCalledWith(
      'EXP_' + stringify(apiKey),
      JSON.stringify({ web_exp_id: 'mock', web_exp_id_v2: 'mock' }),
    );
  });

  test('seeds web_exp_id_v2 from existing web_exp_id when cookie is missing', async () => {
    const key = stringify(apiKey);
    const storageKey = 'EXP_' + key;
    const identityKey = storageKey + '_identity';
    mockGlobal.localStorage.getItem.mockImplementation((name: string) => {
      if (name === storageKey) {
        return JSON.stringify({ web_exp_id: 'existing-id' });
      }
      return null;
    });

    await DefaultWebExperimentClient.getInstance(key, {
      initialFlags: JSON.stringify([]),
      pageObjects: JSON.stringify({}),
    }).start();

    expect(ExperimentClient.prototype.setUser).toHaveBeenCalledWith(
      expect.objectContaining({
        web_exp_id: 'existing-id',
        web_exp_id_v2: 'existing-id',
      }),
    );
    // web_exp_id_v2 and first_seen now share a single _identity cookie object.
    expect(JSON.parse(cookieStore[identityKey])).toEqual(
      expect.objectContaining({ web_exp_id_v2: 'existing-id' }),
    );
    expect(mockGlobal.localStorage.setItem).toHaveBeenCalledWith(
      storageKey,
      JSON.stringify({
        web_exp_id: 'existing-id',
        web_exp_id_v2: 'existing-id',
      }),
    );
  });

  test('does not seed from a local record left over from a refusal', async () => {
    const key = stringify(apiKey);
    const storageKey = 'EXP_' + key;
    // The state a sibling subdomain is left in by a refusal elsewhere: shared
    // cookie gone, the marker that refusal left behind, and a pre-refusal record
    // this origin was never able to sweep. Consent has since been granted again,
    // which is what lets start() reach identity resolution here at all — the
    // path where the seeding above would resurrect the refused id.
    document.cookie = `EXP_${key.slice(0, 10)}_erased=1; path=/`;
    mockGlobal.localStorage.setItem(
      storageKey,
      JSON.stringify({ web_exp_id: 'existing-id' }),
    );

    await DefaultWebExperimentClient.getInstance(key, {
      initialFlags: JSON.stringify([]),
      pageObjects: JSON.stringify({}),
    }).start();

    expect(ExperimentClient.prototype.setUser).not.toHaveBeenCalledWith(
      expect.objectContaining({ web_exp_id_v2: 'existing-id' }),
    );
    expect(ExperimentClient.prototype.setUser).toHaveBeenCalledWith(
      expect.objectContaining({ web_exp_id: 'mock', web_exp_id_v2: 'mock' }),
    );
    expect(mockGlobal.localStorage.removeItem).toHaveBeenCalledWith(storageKey);
  });

  describe.each([
    ['erased elsewhere', true, new Set<string>()],
    ['not erased', false, new Set(['behavior_1'])],
  ])(
    'behavioral state persisted before a refusal (%s)',
    (_label, isErased, expectedBehaviors) => {
      test('hydrates only when no erasure happened', async () => {
        const key = stringify(apiKey);
        const eventsKey = `EXP_${key.slice(0, 10)}_rtbt_events`;
        // EventStorageManager reads the bare global localStorage while the sweep
        // goes through getGlobalScope().localStorage. Those are one object in a
        // browser, so point the mock at the real store to match production —
        // otherwise the sweep can't reach what the manager loads.
        mockGlobal.localStorage = safeGlobal.localStorage;
        safeGlobal.localStorage.clear();
        if (isErased) {
          document.cookie = `EXP_${key.slice(0, 10)}_erased=1; path=/`;
        }
        // What this origin held when consent was refused elsewhere. Enough on
        // its own to satisfy the rule below, so a hydrated copy is observable.
        safeGlobal.localStorage.setItem(
          eventsKey,
          JSON.stringify({
            nextId: 2,
            events: [
              {
                uuid: 'refused-event',
                id: 1,
                event_type: 'click',
                timestamp: Date.now(),
                session_id: 'refused-session',
                properties: {},
              },
            ],
          }),
        );

        const client = DefaultWebExperimentClient.getInstance(key, {
          initialFlags: JSON.stringify([]),
          pageObjects: JSON.stringify({}),
          behavioralTargetingRules: JSON.stringify({
            flag_a: {
              behavior_1: [
                [
                  {
                    condition: {
                      type: 'behavior',
                      event_type: 'click',
                      op: experimentCore.EvaluationOperator.GREATER_THAN_EQUALS,
                      value: 1,
                      time_type: 'rolling',
                      time_value: 7,
                      interval: 'day',
                    },
                  },
                ],
              ],
            },
          }),
        });
        await client.start();

        // The sweep has to precede construction of the behavioral manager: it
        // loads persisted events into memory and evaluates them there, so
        // clearing storage afterwards still leaves a behavior matched from the
        // refused event.
        const matched = (
          client as any
        ).behavioralTargetingManager.getMatchedBehaviors();
        expect(matched.get('flag_a') ?? new Set()).toEqual(expectedBehaviors);
        expect(safeGlobal.localStorage.getItem(eventsKey)).toEqual(
          isErased ? null : expect.any(String),
        );
      });
    },
  );

  test('set web experiment config', () => {
    const mockGlobal = newMockGlobal({
      location: {
        href: 'http://test.com',
        replace: jest.fn(),
        search: '?test=control&PREVIEW=true',
      },
      experimentConfig: {
        useDefaultNavigationHandler: false,
      },
    });
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    mockGetGlobalScope.mockReturnValue(mockGlobal);
    const initialFlags = [
      // remote flag
      createMutateFlag('test-2', 'treatment', [], [], 'remote'),
      // local flag
      createMutateFlag('test-1', 'treatment'),
    ];
    const remoteFlags = [createMutateFlag('test-2', 'treatment')];

    const mockHttpClient = new MockHttpClient(JSON.stringify(remoteFlags));

    const client = DefaultWebExperimentClient.getInstance(
      stringify(apiKey),
      {
        initialFlags: JSON.stringify(initialFlags),
        pageObjects: JSON.stringify({}),
      },
      {
        httpClient: mockHttpClient,
      },
    );
    expect((client as any).config.useDefaultNavigationHandler).toBe(false);
  });

  test('experiment should not run without localStorage', async () => {
    jest
      .spyOn(experimentCore, 'isLocalStorageAvailable')
      .mockReturnValue(false);
    try {
      await DefaultWebExperimentClient.getInstance(stringify(apiKey), {
        initialFlags: JSON.stringify([]),
        pageObjects: JSON.stringify({}),
      }).start();
    } catch (error: any) {
      expect(error.message).toBe(
        'Amplitude Web Experiment Client could not be initialized.',
      );
    }
    expect(mockGlobal.localStorage.getItem).toHaveBeenCalledTimes(0);
  });

  test('treatment variant on control page - should redirect and store in sessionStorage', async () => {
    // Create a fresh mock global for this test
    mockGlobal = newMockGlobal();
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    mockGetGlobalScope.mockReturnValue(mockGlobal);

    const redirectStorageKey = `EXP_${apiKey.toString().slice(0, 10)}_REDIRECT`;

    // Verify sessionStorage is empty before test
    expect(mockGlobal.sessionStorage.getItem(redirectStorageKey)).toBeNull();

    const client = DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: JSON.stringify([
        createRedirectFlag(
          'test',
          'treatment',
          'http://test.com/2',
          undefined,
          DEFAULT_REDIRECT_SCOPE,
        ),
      ]),
      pageObjects: JSON.stringify(DEFAULT_PAGE_OBJECTS),
    });

    // Initialize the client to ensure messageBus is created
    await client.start();

    // Check redirect was called
    expect(mockGlobal.location.replace).toHaveBeenCalledWith(
      'http://test.com/2',
    );

    // isRedirecting must be set so the bootstrap (index.ts) skips
    // removeAntiFlickerCss while the redirect navigation is in-flight.
    expect((client as any).isRedirecting).toBe(true);

    // Directly check if the value was stored in sessionStorage
    const storedValue = mockGlobal.sessionStorage.getItem(redirectStorageKey);
    expect(storedValue).not.toBeNull();

    if (storedValue) {
      const storedRedirects = JSON.parse(storedValue);
      expect(storedRedirects).toHaveProperty('test');
    }

    // Clear exposure tracking before simulating URL change
    mockExposureInternal.mockClear();

    // Ensure messageBus exists before publishing
    if ((client as any).messageBus) {
      // Simulate URL change event after redirect
      (client as any).messageBus.publish('url_change', {});

      // Verify exposureInternal was called with the correct flag key
      expect(mockExposureInternal).toHaveBeenCalledTimes(1);
      expect(mockExposureInternal.mock.calls[0][0]).toBe('test');

      // Check that the sourceVariant parameter contains the expected properties
      const sourceVariant: any = mockExposureInternal.mock.calls[0][1];
      expect(sourceVariant).toBeDefined();
      expect(sourceVariant.variant).toBeDefined();
      expect(sourceVariant.variant.key).toBe('treatment');

      // Verify sessionStorage was cleared after tracking
      expect(mockGlobal.sessionStorage.getItem(redirectStorageKey)).toBeNull();
    }
  });

  test('custom redirect handler - url_change clears isRedirecting and tears down anti-flicker', async () => {
    mockGlobal = newMockGlobal();
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    mockGetGlobalScope.mockReturnValue(mockGlobal);

    const removeAntiFlickerSpy = jest.spyOn(
      antiFlickerUtils,
      'removeAntiFlickerCss',
    );

    const client = DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: JSON.stringify([
        createRedirectFlag(
          'test',
          'treatment',
          'http://test.com/2',
          undefined,
          DEFAULT_REDIRECT_SCOPE,
        ),
      ]),
      pageObjects: JSON.stringify(DEFAULT_PAGE_OBJECTS),
    });

    // Route the redirect through a custom handler (SPA soft nav): the JS context
    // survives, so a hard location.replace() is never called.
    const customHandler = jest.fn();
    client.setRedirectHandler(customHandler);

    await client.start();

    // Custom handler drives navigation; no hard redirect.
    expect(customHandler).toHaveBeenCalledWith('http://test.com/2');
    expect(mockGlobal.location.replace).toHaveBeenCalledTimes(0);

    // While the soft nav is in-flight the overlay must stay up.
    expect((client as any).isRedirecting).toBe(true);
    removeAntiFlickerSpy.mockClear();

    // The soft nav commits and emits url_change: isRedirecting must reset and the
    // overlay must be torn down so it (and any customer #amp-exp-css) is not left
    // covering the destination route.
    (client as any).messageBus.publish('url_change', {});

    expect((client as any).isRedirecting).toBe(false);
    expect(removeAntiFlickerSpy).toHaveBeenCalledTimes(1);
  });

  test('SPA pushState to targeted page - should redirect and log exposure', async () => {
    mockGlobal = newMockGlobal({
      location: {
        href: 'http://test.com/y',
        pathname: '/y',
      },
    });
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    mockGetGlobalScope.mockReturnValue(mockGlobal);

    const pageObjects = {
      test: createPageObject('A', 'url_change', undefined, 'http://test.com/x'),
    };

    const client = DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: JSON.stringify([
        createRedirectFlag(
          'test',
          'treatment',
          'http://test.com/x?param=v',
          undefined,
          DEFAULT_REDIRECT_SCOPE,
        ),
      ]),
      pageObjects: JSON.stringify(pageObjects),
    });

    await client.start();

    // On /y the page object is inactive — no redirect yet.
    expect(mockGlobal.location.replace).toHaveBeenCalledTimes(0);
    mockExposureInternal.mockClear();

    mockGlobal.history.pushState({}, '', 'http://test.com/x');
    await flushAsyncWork();

    expect(mockGlobal.location.replace).toHaveBeenCalledWith(
      'http://test.com/x?param=v',
    );
    expect((client as any).previousUrl).toBe('http://test.com/x');
  });

  test('SPA redirect does not re-fire after landing on redirect URL', async () => {
    mockGlobal = newMockGlobal({
      location: {
        href: 'http://test.com/y',
        pathname: '/y',
      },
    });
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    mockGetGlobalScope.mockReturnValue(mockGlobal);

    const pageObjects = {
      test: createPageObject('A', 'url_change', undefined, 'http://test.com/x'),
    };

    const client = DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: JSON.stringify([
        createRedirectFlag(
          'test',
          'treatment',
          'http://test.com/x?param=v',
          undefined,
          DEFAULT_REDIRECT_SCOPE,
        ),
      ]),
      pageObjects: JSON.stringify(pageObjects),
    });
    client.setRedirectHandler((url) => {
      mockGlobal.history.pushState({}, '', url);
    });

    await client.start();
    mockGlobal.history.pushState({}, '', 'http://test.com/x');
    await flushAsyncWork();

    expect(mockGlobal.location.href).toBe('http://test.com/x?param=v');
    const replaceCallsAfterRedirect =
      mockGlobal.location.replace.mock.calls.length;

    // Post-redirect url_change (already published by the soft-nav pushState)
    // must not re-apply the redirect.
    mockGlobal.location.replace.mockClear();
    (client as any).messageBus.publish('url_change', {});
    await flushAsyncWork();

    expect(mockGlobal.location.replace).toHaveBeenCalledTimes(0);
    expect(replaceCallsAfterRedirect).toBe(0);
  });

  test('hash-router: a different hash route is a different destination and still redirects', async () => {
    // Regression guard for the removed urlWithoutHash compare, which stripped the
    // hash before comparing and so treated /#/home and /#/browse as the same
    // destination — wrongly skipping the redirect on hash-router sites.
    mockGlobal = newMockGlobal({
      location: {
        href: 'http://test.com/#/home',
        pathname: '/',
        hash: '#/home',
      },
    });
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    mockGetGlobalScope.mockReturnValue(mockGlobal);

    await DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: JSON.stringify([
        createRedirectFlag(
          'test',
          'treatment',
          'http://test.com/#/browse',
          undefined,
          DEFAULT_REDIRECT_SCOPE,
        ),
      ]),
      pageObjects: JSON.stringify({
        test: createPageObject(
          'A',
          'url_change',
          undefined,
          'http://test.com/#/home',
        ),
      }),
    }).start();

    expect(mockGlobal.location.replace).toHaveBeenCalledWith(
      'http://test.com/#/browse',
    );
  });

  test('anchor on the destination page does not re-fire the redirect', async () => {
    // The user already landed on the destination and clicked an in-page anchor.
    // The anchor belongs to the same document, so the target resolves to the
    // current URL and the destination guard stops the redirect.
    mockGlobal = newMockGlobal({
      location: {
        href: 'http://test.com/browse?rec=demo#section',
        pathname: '/browse',
        search: '?rec=demo',
        hash: '#section',
      },
    });
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    mockGetGlobalScope.mockReturnValue(mockGlobal);

    await DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: JSON.stringify([
        createRedirectFlag(
          'test',
          'treatment',
          'http://test.com/browse?rec=demo',
          undefined,
          DEFAULT_REDIRECT_SCOPE,
        ),
      ]),
      pageObjects: JSON.stringify({
        test: createPageObject(
          'A',
          'url_change',
          undefined,
          'http://test.com/browse*',
        ),
      }),
    }).start();

    expect(mockGlobal.location.replace).not.toHaveBeenCalled();
  });

  test('hash-router: a hash route is left behind when the redirect names no hash', async () => {
    // The redirect target carries no hash, so the current route hash must not
    // be treated as part of the destination — otherwise the user never leaves
    // the route they are on.
    mockGlobal = newMockGlobal({
      location: {
        href: 'http://test.com/#/home',
        pathname: '/',
        hash: '#/home',
      },
    });
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    mockGetGlobalScope.mockReturnValue(mockGlobal);

    await DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: JSON.stringify([
        createRedirectFlag(
          'test',
          'treatment',
          'http://test.com/?exp=1',
          undefined,
          DEFAULT_REDIRECT_SCOPE,
        ),
      ]),
      pageObjects: JSON.stringify({
        test: createPageObject(
          'A',
          'url_change',
          undefined,
          'http://test.com*',
        ),
      }),
    }).start();

    expect(mockGlobal.location.replace).toHaveBeenCalledWith(
      'http://test.com/?exp=1',
    );
  });

  test('hard load onto clean URL from the redirect destination - should redirect', async () => {
    mockGlobal = newMockGlobal({
      location: {
        href: 'http://test.com/x',
        pathname: '/x',
      },
      document: { referrer: 'http://test.com/x?param=v' },
    });
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    mockGetGlobalScope.mockReturnValue(mockGlobal);

    await DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: JSON.stringify([
        createRedirectFlag(
          'test',
          'treatment',
          'http://test.com/x?param=v',
          undefined,
          DEFAULT_REDIRECT_SCOPE,
        ),
      ]),
      pageObjects: JSON.stringify({
        test: createPageObject(
          'A',
          'url_change',
          undefined,
          'http://test.com/x',
        ),
      }),
    }).start();

    expect(mockGlobal.location.replace).toHaveBeenCalledWith(
      'http://test.com/x?param=v',
    );
  });

  test('soft nav onto clean URL from the redirect destination - should redirect', async () => {
    mockGlobal = newMockGlobal({
      location: {
        href: 'http://test.com/x?param=v',
        pathname: '/x',
        search: '?param=v',
      },
    });
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    mockGetGlobalScope.mockReturnValue(mockGlobal);

    const client = DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: JSON.stringify([
        createRedirectFlag(
          'test',
          'treatment',
          'http://test.com/x?param=v',
          undefined,
          DEFAULT_REDIRECT_SCOPE,
        ),
      ]),
      pageObjects: JSON.stringify({
        test: createPageObject(
          'A',
          'url_change',
          undefined,
          'http://test.com/x',
        ),
      }),
    });

    // Already on the destination: the target-URL guard keeps it from firing.
    await client.start();
    expect(mockGlobal.location.replace).toHaveBeenCalledTimes(0);

    // Re-entering the clean URL must redirect again.
    mockGlobal.history.pushState({}, '', 'http://test.com/x');
    await flushAsyncWork();

    expect(mockGlobal.location.replace).toHaveBeenCalledWith(
      'http://test.com/x?param=v',
    );
  });

  test('stick-detector (soft nav) - app stripping the param without interaction is suppressed', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {
      // swallow expected loop warnings
    });

    try {
      mockGlobal = newMockGlobal({
        location: {
          href: 'http://test.com/y',
          pathname: '/y',
        },
      });
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-ignore
      mockGetGlobalScope.mockReturnValue(mockGlobal);

      const client = DefaultWebExperimentClient.getInstance(stringify(apiKey), {
        initialFlags: JSON.stringify([
          createRedirectFlag(
            'test',
            'treatment',
            'http://test.com/x?param=v',
            undefined,
            DEFAULT_REDIRECT_SCOPE,
          ),
        ]),
        pageObjects: JSON.stringify({
          test: createPageObject(
            'A',
            'url_change',
            undefined,
            'http://test.com/x',
          ),
        }),
      });
      const customHandler = jest.fn((url: string) => {
        mockGlobal.history.pushState({}, '', url);
      });
      client.setRedirectHandler(customHandler);

      await client.start();

      // Enter the targeted page: fires the redirect to /x?param=v (call #1).
      mockGlobal.history.pushState({}, '', 'http://test.com/x');
      await flushAsyncWork();
      expect(customHandler).toHaveBeenCalledTimes(1);

      // Adversarial app strips the param straight back to /x with no user
      // interaction in between — a self-driving loop. It must be suppressed.
      mockGlobal.history.pushState({}, '', 'http://test.com/x');
      await flushAsyncWork();
      mockGlobal.history.pushState({}, '', 'http://test.com/x');
      await flushAsyncWork();

      expect(customHandler).toHaveBeenCalledTimes(1);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('redirect loop detected'),
      );
    } finally {
      warnSpy.mockRestore();
    }
  });

  test('stick-detector (soft nav) - re-entry after a user interaction is never suppressed', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {
      // fail loudly below instead
    });

    try {
      mockGlobal = newMockGlobal({
        location: {
          href: 'http://test.com/y',
          pathname: '/y',
        },
      });
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-ignore
      mockGetGlobalScope.mockReturnValue(mockGlobal);

      const client = DefaultWebExperimentClient.getInstance(stringify(apiKey), {
        initialFlags: JSON.stringify([
          createRedirectFlag(
            'test',
            'treatment',
            'http://test.com/x?param=v',
            undefined,
            DEFAULT_REDIRECT_SCOPE,
          ),
        ]),
        pageObjects: JSON.stringify({
          test: createPageObject(
            'A',
            'url_change',
            undefined,
            'http://test.com/x',
          ),
        }),
      });
      const customHandler = jest.fn((url: string) => {
        mockGlobal.history.pushState({}, '', url);
      });
      client.setRedirectHandler(customHandler);

      await client.start();

      // home -> browse -> back -> browse ... driven by a person. Each leg is
      // preceded by an interaction (click/back), which clears the marker, so the
      // redirect must fire every single time no matter how many round trips.
      for (let i = 0; i < 10; i++) {
        mockGlobal.dispatchEvent({ type: 'pointerdown' } as Event);
        mockGlobal.history.pushState({}, '', 'http://test.com/x');
        await flushAsyncWork();
        expect(customHandler).toHaveBeenCalledTimes(i + 1);

        mockGlobal.dispatchEvent({ type: 'popstate' } as Event);
        mockGlobal.history.pushState({}, '', 'http://test.com/y');
        await flushAsyncWork();
      }
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  test('stick-detector (hard nav) - a server strip back to the source is suppressed on the next load', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {
      // swallow expected loop warnings
    });

    try {
      // A redirect fired on a prior load and never reached the target: the server
      // 302'd the param away and we bounced back to the source. The marker it left
      // (landed:false) is still in sessionStorage.
      const key = stringify(apiKey);
      mockGlobal = newMockGlobal({
        location: {
          href: 'http://test.com/x',
          pathname: '/x',
        },
      });
      mockGlobal.sessionStorage.setItem(
        `EXP_${key.slice(0, 10)}_REDIRECT_MARKER`,
        JSON.stringify({
          test: {
            from: 'http://test.com/x',
            target: 'http://test.com/x?param=v',
            distinguishingParams: ['param'],
            landed: false,
          },
        }),
      );
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-ignore
      mockGetGlobalScope.mockReturnValue(mockGlobal);

      await DefaultWebExperimentClient.getInstance(key, {
        initialFlags: JSON.stringify([
          createRedirectFlag(
            'test',
            'treatment',
            'http://test.com/x?param=v',
            undefined,
            DEFAULT_REDIRECT_SCOPE,
          ),
        ]),
        pageObjects: JSON.stringify({
          test: createPageObject(
            'A',
            'url_change',
            undefined,
            'http://test.com/x',
          ),
        }),
      }).start();

      expect(mockGlobal.location.replace).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('redirect loop detected'),
      );
    } finally {
      warnSpy.mockRestore();
    }
  });

  test('stick-detector (hard nav) - typing the clean URL after a stuck landing is not a strip', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {
      // fail loudly below instead
    });

    try {
      // The redirect previously stuck (marker landed:true). The user then typed
      // the clean URL into the address bar — a fresh load at the source. That is
      // user navigation, not a strip: the redirect must fire and nothing warns.
      const key = stringify(apiKey);
      mockGlobal = newMockGlobal({
        location: {
          href: 'http://test.com/x',
          pathname: '/x',
        },
      });
      mockGlobal.sessionStorage.setItem(
        `EXP_${key.slice(0, 10)}_REDIRECT_MARKER`,
        JSON.stringify({
          test: {
            from: 'http://test.com/x',
            target: 'http://test.com/x?param=v',
            distinguishingParams: ['param'],
            landed: true,
          },
        }),
      );
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-ignore
      mockGetGlobalScope.mockReturnValue(mockGlobal);

      await DefaultWebExperimentClient.getInstance(key, {
        initialFlags: JSON.stringify([
          createRedirectFlag(
            'test',
            'treatment',
            'http://test.com/x?param=v',
            undefined,
            DEFAULT_REDIRECT_SCOPE,
          ),
        ]),
        pageObjects: JSON.stringify({
          test: createPageObject(
            'A',
            'url_change',
            undefined,
            'http://test.com/x',
          ),
        }),
      }).start();

      expect(mockGlobal.location.replace).toHaveBeenCalledWith(
        'http://test.com/x?param=v',
      );
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  test('stick-detector (hash router) - a strip back to the source hash route is suppressed', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {
      // swallow expected loop warnings
    });

    try {
      // A hash-only redirect (#/home -> #/browse) fired on a prior load and the
      // app routed straight back to #/home. Because the loop predicate is
      // hash-aware, #/home is the source (not the target), so this is a strip.
      const key = stringify(apiKey);
      mockGlobal = newMockGlobal({
        location: {
          href: 'http://test.com/#/home',
          pathname: '/',
          hash: '#/home',
        },
      });
      mockGlobal.sessionStorage.setItem(
        `EXP_${key.slice(0, 10)}_REDIRECT_MARKER`,
        JSON.stringify({
          test: {
            from: 'http://test.com/#/home',
            target: 'http://test.com/#/browse',
            distinguishingParams: [],
            landed: false,
          },
        }),
      );
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-ignore
      mockGetGlobalScope.mockReturnValue(mockGlobal);

      await DefaultWebExperimentClient.getInstance(key, {
        initialFlags: JSON.stringify([
          createRedirectFlag(
            'test',
            'treatment',
            'http://test.com/#/browse',
            undefined,
            DEFAULT_REDIRECT_SCOPE,
          ),
        ]),
        pageObjects: JSON.stringify({
          test: createPageObject(
            'A',
            'url_change',
            undefined,
            'http://test.com/#/home',
          ),
        }),
      }).start();

      expect(mockGlobal.location.replace).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('redirect loop detected'),
      );
    } finally {
      warnSpy.mockRestore();
    }
  });

  test('stick-detector (hash router) - the stuck target route is not read as a strip', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {
      // fail loudly below instead
    });

    try {
      // The hash redirect stuck at #/browse (landed:true). A hash-aware compare
      // must see #/browse as the target, not the source, so nothing is suppressed
      // and the destination guard leaves the user in place.
      const key = stringify(apiKey);
      mockGlobal = newMockGlobal({
        location: {
          href: 'http://test.com/#/browse',
          pathname: '/',
          hash: '#/browse',
        },
      });
      mockGlobal.sessionStorage.setItem(
        `EXP_${key.slice(0, 10)}_REDIRECT_MARKER`,
        JSON.stringify({
          test: {
            from: 'http://test.com/#/home',
            target: 'http://test.com/#/browse',
            distinguishingParams: [],
            landed: false,
          },
        }),
      );
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-ignore
      mockGetGlobalScope.mockReturnValue(mockGlobal);

      await DefaultWebExperimentClient.getInstance(key, {
        initialFlags: JSON.stringify([
          createRedirectFlag(
            'test',
            'treatment',
            'http://test.com/#/browse',
            undefined,
            DEFAULT_REDIRECT_SCOPE,
          ),
        ]),
        pageObjects: JSON.stringify({
          test: createPageObject(
            'A',
            'url_change',
            undefined,
            'http://test.com/#/browse',
          ),
        }),
      }).start();

      expect(mockGlobal.location.replace).not.toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  test('invalid targeting cannot block startup or activate an excluded page', async () => {
    const excluded = createPageObject('A', 'url_change', undefined, 'test.com');
    excluded.A.conditions?.[0].push({
      op: 'regex does not match',
      selector: ['context', 'page', 'url'],
      values: ['('],
    });
    const client = DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: '[]',
      pageObjects: JSON.stringify({
        excluded,
        invalid: createPageObject('B', 'url_change', undefined, '('),
        valid: createPageObject('C', 'url_change', undefined, '/offers'),
      }),
    });

    await client.start();
    expect(client.getActivePages()).toEqual({});
    mockGlobal.history.pushState({}, '', '/offers');
    expect(Object.keys(client.getActivePages())).toEqual(['valid']);
  });

  test.each(['pushState', 'replaceState'])(
    'SPA %s clears a failing page and continues navigation',
    async (method) => {
      mockGlobal.history.replaceState.mockImplementation(
        mockGlobal.history.pushState.getMockImplementation(),
      );
      const client = DefaultWebExperimentClient.getInstance(stringify(apiKey), {
        initialFlags: '[]',
        pageObjects: JSON.stringify({
          ...DEFAULT_PAGE_OBJECTS,
          next: createPageObject('B', 'url_change', undefined, '/next'),
        }),
      });
      await client.start();
      expect(Object.keys(client.getActivePages())).toEqual(['test']);

      const evaluate = jest
        .spyOn(experimentCore.EvaluationEngine.prototype, 'evaluateConditions')
        .mockImplementationOnce(() => {
          throw new Error('page evaluation failed');
        });
      try {
        const previous = mockGlobal.location.href;
        mockGlobal.history[method]({}, '', '/next');
        expect(mockGlobal.location.href).toBe('http://test.com/next');
        expect(mockGlobal.webExperiment.previousUrl).toBe(previous);
        expect(Object.keys(client.getActivePages())).toEqual(['next']);
      } finally {
        evaluate.mockRestore();
      }
    },
  );

  test('native history errors still reach the host application', async () => {
    const error = new DOMException('Invalid state', 'DataCloneError');
    mockGlobal.history.pushState.mockImplementationOnce(() => {
      throw error;
    });
    const client = DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: '[]',
      pageObjects: '{}',
    });
    await client.start();

    expect(() => mockGlobal.history.pushState({}, '', '/next')).toThrow(error);
  });

  test('a rejected variant update is reported without stopping later updates', async () => {
    const client = DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: '[]',
      pageObjects: JSON.stringify(DEFAULT_PAGE_OBJECTS),
    });
    await client.start();
    const record = jest.spyOn(DebugRecorder, 'push');
    const apply = jest
      .spyOn(client, 'applyVariants')
      .mockRejectedValueOnce(new Error('variant update failed'));
    try {
      mockGlobal.history.pushState({}, '', '/first');
      await flushAsyncWork();
      expect(record).toHaveBeenCalledWith('subscriber_error', 'url_change');
      mockGlobal.history.pushState({}, '', '/second');
      await flushAsyncWork();
      expect(apply).toHaveBeenCalledTimes(2);
    } finally {
      apply.mockRestore();
      record.mockRestore();
    }
  });

  test('SPA popstate sets previousUrl to the genuinely prior URL', async () => {
    mockGlobal = newMockGlobal({
      location: {
        href: 'http://test.com/y',
        pathname: '/y',
      },
    });
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    mockGetGlobalScope.mockReturnValue(mockGlobal);

    const pageObjects = {
      test: createPageObject('A', 'url_change', undefined, 'http://test.com/x'),
    };

    const client = DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: JSON.stringify([
        createRedirectFlag(
          'test',
          'treatment',
          'http://test.com/x?param=v',
          undefined,
          DEFAULT_REDIRECT_SCOPE,
        ),
      ]),
      pageObjects: JSON.stringify(pageObjects),
    });
    client.setRedirectHandler((url) => {
      mockGlobal.history.pushState({}, '', url);
    });

    await client.start();

    // /y → /x soft nav should redirect to /x?param=v
    mockGlobal.history.pushState({}, '', 'http://test.com/x');
    await flushAsyncWork();
    expect(mockGlobal.location.href).toBe('http://test.com/x?param=v');

    // Simulate back to /y: update location then fire popstate.
    mockGlobal.location._syncFromHref('http://test.com/y');
    mockGlobal.dispatchEvent(new Event('popstate'));
    await flushAsyncWork();

    expect((client as any).previousUrl).toBe('http://test.com/x?param=v');

    // Forward again to /x — previousUrl is /y, so redirect must fire.
    mockGlobal.location.replace.mockClear();
    mockGlobal.history.pushState({}, '', 'http://test.com/x');
    await flushAsyncWork();

    expect(mockGlobal.location.href).toBe('http://test.com/x?param=v');
  });

  test('custom redirect handler - soft nav then url_change still clears isRedirecting', async () => {
    mockGlobal = newMockGlobal({
      location: {
        href: 'http://test.com/y',
        pathname: '/y',
      },
    });
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    mockGetGlobalScope.mockReturnValue(mockGlobal);

    const removeAntiFlickerSpy = jest.spyOn(
      antiFlickerUtils,
      'removeAntiFlickerCss',
    );

    const pageObjects = {
      test: createPageObject('A', 'url_change', undefined, 'http://test.com/x'),
    };

    const client = DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: JSON.stringify([
        createRedirectFlag(
          'test',
          'treatment',
          'http://test.com/x?param=v',
          undefined,
          DEFAULT_REDIRECT_SCOPE,
        ),
      ]),
      pageObjects: JSON.stringify(pageObjects),
    });
    client.setRedirectHandler((url) => {
      mockGlobal.history.pushState({}, '', url);
    });

    await client.start();
    removeAntiFlickerSpy.mockClear();

    mockGlobal.history.pushState({}, '', 'http://test.com/x');
    await flushAsyncWork();

    // Soft redirect's own pushState publishes url_change, which clears the flag.
    expect((client as any).isRedirecting).toBe(false);
    expect(removeAntiFlickerSpy).toHaveBeenCalled();
  });

  test('control variant on control page - should not redirect but call exposure', async () => {
    // Capture before start(); setupLocationChangePublisher wraps history methods.
    const replaceStateSpy = mockGlobal.history.replaceState;

    await DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: JSON.stringify([
        createRedirectFlag('test', 'control', 'http://test.com/2'),
      ]),
      pageObjects: JSON.stringify(DEFAULT_PAGE_OBJECTS),
    }).start();

    // No redirect should happen
    expect(mockGlobal.location.replace).toHaveBeenCalledTimes(0);

    // Exposure should be tracked
    expect(mockExposure).toHaveBeenCalledWith('test');

    // No history manipulation
    expect(replaceStateSpy).toHaveBeenCalledTimes(0);

    // No redirect info should be stored
    const redirectStorageKey = `EXP_${apiKey.toString().slice(0, 10)}_REDIRECT`;
    const storedRedirectsCall =
      mockGlobal.sessionStorage.setItem.mock.calls.find(
        (call) => call[0] === redirectStorageKey,
      );
    expect(storedRedirectsCall).toBeFalsy();
  });

  test('preview - force control variant', async () => {
    const mockGlobal = newMockGlobal({
      location: {
        href: 'http://test.com',
        replace: jest.fn(),
        search: '?test=control&PREVIEW=true',
      },
    });
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    mockGetGlobalScope.mockReturnValue(mockGlobal);
    const replaceStateSpy = mockGlobal.history.replaceState;

    await DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: JSON.stringify([
        createRedirectFlag('test', 'treatment', 'http://test.com/2'),
      ]),
      pageObjects: JSON.stringify(DEFAULT_PAGE_OBJECTS),
    }).start();
    expect(mockGlobal.location.replace).toHaveBeenCalledTimes(0);
    expect(replaceStateSpy).toHaveBeenCalledWith({}, '', 'http://test.com/');
    expect(mockExposureInternal).toHaveBeenCalledWith('test', {
      variant: {
        key: 'control',
        value: 'control',
        metadata: {
          deliveryMethod: 'web',
          url: 'http://localhost/',
        },
      },
      source: 'local-evaluation',
      hasDefaultVariant: false,
    });
  });

  test('preview - force treatment variant when on control page', async () => {
    const mockGlobal = newMockGlobal({
      location: {
        href: 'http://test.com/',
        search: '?test=treatment&PREVIEW=true',
      },
    });
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    mockGetGlobalScope.mockReturnValue(mockGlobal);

    const redirectStorageKey = `EXP_${apiKey.toString().slice(0, 10)}_REDIRECT`;

    const client = DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: JSON.stringify([
        createRedirectFlag(
          'test',
          'control',
          'http://test.com/2',
          undefined,
          DEFAULT_REDIRECT_SCOPE,
        ),
      ]),
      pageObjects: JSON.stringify(DEFAULT_PAGE_OBJECTS),
    });

    await client.start();

    expect(mockGlobal.location.replace).toHaveBeenCalledWith(
      'http://test.com/2',
    );

    // Check if redirect info was stored in sessionStorage
    const storedValue = mockGlobal.sessionStorage.getItem(redirectStorageKey);
    expect(storedValue).not.toBeNull();

    if (storedValue) {
      const storedRedirects = JSON.parse(storedValue);
      expect(storedRedirects).toHaveProperty('test');
    }

    // Clear exposure tracking before simulating URL change
    mockExposureInternal.mockClear();
    mockExposure.mockClear();

    // Simulate URL change event after redirect
    (client as any).messageBus.publish('url_change', {});

    // Verify exposureInternal was called with the correct flag key
    expect(mockExposureInternal).toHaveBeenCalledTimes(1);
    expect(mockExposureInternal.mock.calls[0][0]).toBe('test');

    // Check that the sourceVariant parameter contains the expected properties
    const sourceVariant: any = mockExposureInternal.mock.calls[0][1];
    expect(sourceVariant).toBeDefined();
    expect(sourceVariant.variant).toBeDefined();
    expect(sourceVariant.variant.key).toBe('treatment'); // Preview forces treatment

    // Verify sessionStorage was cleared after tracking
    expect(mockGlobal.sessionStorage.getItem(redirectStorageKey)).toBeNull();
  });

  test('preview - force treatment variant when on treatment page', () => {
    const mockGlobal = newMockGlobal({
      location: {
        href: 'http://test.com/2',
        replace: jest.fn(),
        search: '?test=treatment&PREVIEW=true',
      },
    });
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    mockGetGlobalScope.mockReturnValue(mockGlobal);

    const client = DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: JSON.stringify([
        createRedirectFlag('test', 'treatment', 'http://test.com/2', undefined),
      ]),
      pageObjects: JSON.stringify(DEFAULT_PAGE_OBJECTS),
    });
    const replaceStateSpy = mockGlobal.history.replaceState;

    void client.start();

    expect(mockGlobal.location.replace).toHaveBeenCalledTimes(0);
    expect(mockExposure).toHaveBeenCalledTimes(0);
    expect(replaceStateSpy).toHaveBeenCalledWith({}, '', 'http://test.com/2');
  });

  test('concatenate query params from original and redirected url', async () => {
    const mockGlobal = newMockGlobal({
      location: {
        href: 'http://test.com/?param1=a&param2=b',
        replace: jest.fn(),
        search: '?param1=a&param2=b',
      },
    });
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    mockGetGlobalScope.mockReturnValue(mockGlobal);

    const redirectStorageKey = `EXP_${apiKey.toString().slice(0, 10)}_REDIRECT`;

    const client = DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: JSON.stringify([
        createRedirectFlag(
          'test',
          'treatment',
          'http://test.com/2?param3=c',
          'http://test.com/',
          DEFAULT_REDIRECT_SCOPE,
        ),
      ]),
      pageObjects: JSON.stringify(DEFAULT_PAGE_OBJECTS),
    });

    await client.start();

    expect(mockGlobal.location.replace).toHaveBeenCalledWith(
      'http://test.com/2?param3=c&param1=a&param2=b',
    );

    // Check if redirect info was stored in sessionStorage
    const storedValue = mockGlobal.sessionStorage.getItem(redirectStorageKey);
    expect(storedValue).not.toBeNull();

    if (storedValue) {
      const storedRedirects = JSON.parse(storedValue);
      expect(storedRedirects).toHaveProperty('test');
    }

    // Clear exposure tracking before simulating URL change
    mockExposureInternal.mockClear();
    mockExposure.mockClear();

    // Simulate URL change event after redirect
    (client as any).messageBus.publish('url_change', {});

    // Verify exposureInternal was called with the correct flag key
    expect(mockExposureInternal).toHaveBeenCalledTimes(1);
    expect(mockExposureInternal.mock.calls[0][0]).toBe('test');

    // Check that the sourceVariant parameter contains the expected properties
    const sourceVariant: any = mockExposureInternal.mock.calls[0][1];
    expect(sourceVariant).toBeDefined();
    expect(sourceVariant.variant).toBeDefined();
    expect(sourceVariant.variant.key).toBe('treatment');

    // Verify sessionStorage was cleared after tracking
    expect(mockGlobal.sessionStorage.getItem(redirectStorageKey)).toBeNull();
  });

  test('cross-subdomain redirect - should store and fire impressions', async () => {
    // Start on subdomain1.example.com
    const mockGlobal = newMockGlobal({
      location: {
        href: 'http://subdomain1.example.com/',
        replace: jest.fn(),
        search: '',
      },
      experimentConfig: { redirectConfig: { encodeRedirectInCookie: true } },
    });
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    mockGetGlobalScope.mockReturnValue(mockGlobal);

    const redirectStorageKey = `EXP_${apiKey.toString().slice(0, 10)}_REDIRECT`;

    // Create page object for subdomain1
    const pageObjects = {
      test: createPageObject(
        'A',
        'url_change',
        undefined,
        'http://subdomain1.example.com',
      ),
    };

    const client = DefaultWebExperimentClient.getInstance(
      stringify(apiKey),
      {
        initialFlags: JSON.stringify([
          createRedirectFlag(
            'test',
            'treatment',
            'http://subdomain2.example.com/target',
            undefined,
            DEFAULT_REDIRECT_SCOPE,
          ),
        ]),
        pageObjects: JSON.stringify(pageObjects),
      },
      { redirectConfig: { encodeRedirectInCookie: true } },
    );

    await client.start();

    // Check redirect was called
    expect(mockGlobal.location.replace).toHaveBeenCalledWith(
      'http://subdomain2.example.com/target',
    );

    // Wait for async cookie operations to complete
    await new Promise((resolve) => setTimeout(resolve, 10));

    // Check if redirect info was stored in cookies (should use root domain example.com)
    const storedRedirects = getCookieStore()[redirectStorageKey];
    expect(storedRedirects).toBeDefined();
    expect(storedRedirects).toHaveProperty('test');

    // Clear exposure tracking before simulating navigation to subdomain2
    mockExposureInternal.mockClear();

    // Simulate landing on subdomain2.example.com
    const mockGlobal2 = newMockGlobal({
      location: {
        href: 'http://subdomain2.example.com/target',
        replace: jest.fn(),
        search: '',
      },
      experimentConfig: { redirectConfig: { encodeRedirectInCookie: true } },
    });
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    mockGetGlobalScope.mockReturnValue(mockGlobal2);

    // Create new client instance on subdomain2
    const client2 = DefaultWebExperimentClient.getInstance(
      stringify(apiKey),
      {
        initialFlags: JSON.stringify([
          createRedirectFlag(
            'test',
            'treatment',
            'http://subdomain2.example.com/target',
            undefined,
            DEFAULT_REDIRECT_SCOPE,
          ),
        ]),
        pageObjects: JSON.stringify(pageObjects),
      },
      { redirectConfig: { encodeRedirectInCookie: true } },
    );

    await client2.start();

    // Wait for async operations to complete
    await new Promise((resolve) => setTimeout(resolve, 10));

    // Verify exposureInternal was called with the correct flag key
    expect(mockExposureInternal).toHaveBeenCalled();
    const exposureCalls = mockExposureInternal.mock.calls.filter(
      (call) => call[0] === 'test',
    );
    expect(exposureCalls.length).toBeGreaterThan(0);

    const sourceVariant: any = exposureCalls[0][1];
    expect(sourceVariant).toBeDefined();
    expect(sourceVariant.variant).toBeDefined();
    expect(sourceVariant.variant.key).toBe('treatment');
  });

  test('cross-domain redirect - should not store impressions', async () => {
    // Start on example.com
    const mockGlobal = newMockGlobal({
      location: {
        href: 'http://example.com/',
        replace: jest.fn(),
        search: '',
      },
    });
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    mockGetGlobalScope.mockReturnValue(mockGlobal);

    const redirectStorageKey = `EXP_${apiKey.toString().slice(0, 10)}_REDIRECT`;

    // Create page object for example.com
    const pageObjects = {
      test: createPageObject(
        'A',
        'url_change',
        undefined,
        'http://example.com',
      ),
    };

    const client = DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: JSON.stringify([
        createRedirectFlag(
          'test',
          'treatment',
          'http://different.com/target', // Different root domain
          undefined,
          DEFAULT_REDIRECT_SCOPE,
        ),
      ]),
      pageObjects: JSON.stringify(pageObjects),
    });

    await client.start();

    // Check redirect was called (the redirect itself still happens)
    expect(mockGlobal.location.replace).toHaveBeenCalledWith(
      'http://different.com/target',
    );

    // Wait for async cookie operations to complete
    await new Promise((resolve) => setTimeout(resolve, 10));

    // Check that redirect info was NOT stored in cookies (different domain)
    const storedRedirects = getCookieStore()[redirectStorageKey];
    expect(storedRedirects).toBeUndefined();
  });

  test('localhost subdomain redirect - should store and fire impressions', async () => {
    // Start on localhost
    const mockGlobal = newMockGlobal({
      location: {
        href: 'http://localhost:3000/',
        replace: jest.fn(),
        search: '',
      },
      experimentConfig: { redirectConfig: { encodeRedirectInCookie: true } },
    });
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    mockGetGlobalScope.mockReturnValue(mockGlobal);

    const redirectStorageKey = `EXP_${apiKey.toString().slice(0, 10)}_REDIRECT`;

    // Create page object for localhost
    const pageObjects = {
      test: createPageObject(
        'A',
        'url_change',
        undefined,
        'http://localhost:3000',
      ),
    };

    const client = DefaultWebExperimentClient.getInstance(
      stringify(apiKey),
      {
        initialFlags: JSON.stringify([
          createRedirectFlag(
            'test',
            'treatment',
            'http://sign.localhost:3000/target',
            undefined,
            DEFAULT_REDIRECT_SCOPE,
          ),
        ]),
        pageObjects: JSON.stringify(pageObjects),
      },
      { redirectConfig: { encodeRedirectInCookie: true } },
    );

    await client.start();

    // Check redirect was called (redirects are commented out in current code)
    // expect(mockGlobal.location.replace).toHaveBeenCalledWith(
    //   'http://sign.localhost:3000/target',
    // );

    // Wait for async cookie operations to complete
    await new Promise((resolve) => setTimeout(resolve, 10));

    // Check if redirect info was stored in cookies (should use root domain localhost)
    const storedRedirects = getCookieStore()[redirectStorageKey];
    expect(storedRedirects).toBeDefined();
    expect(storedRedirects).toHaveProperty('test');
  });

  test('should behave as control variant when payload is empty', async () => {
    await DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: JSON.stringify([
        createRedirectFlag(
          'test',
          'control',
          'http://test.com/2?param3=c',
          undefined,
          DEFAULT_REDIRECT_SCOPE,
        ),
      ]),
      pageObjects: JSON.stringify(DEFAULT_PAGE_OBJECTS),
    }).start();

    expect(mockGlobal.location.replace).not.toHaveBeenCalled();
    expect(mockExposure).toHaveBeenCalledWith('test');
  });

  test('on targeted page, should call exposure and store in sessionStorage', async () => {
    // Create a fresh mock global
    const mockGlobal = newMockGlobal({
      location: {
        href: 'http://test.com',
        replace: jest.fn(),
      },
    });
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    mockGetGlobalScope.mockReturnValue(mockGlobal);

    const redirectStorageKey = `EXP_${apiKey.toString().slice(0, 10)}_REDIRECT`;

    // Verify sessionStorage is empty before test
    expect(mockGlobal.sessionStorage.getItem(redirectStorageKey)).toBeNull();

    const client = DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: JSON.stringify([
        createRedirectFlag(
          'test',
          'treatment',
          'http://test.com/2',
          undefined,
          DEFAULT_REDIRECT_SCOPE,
        ),
      ]),
      pageObjects: JSON.stringify(DEFAULT_PAGE_OBJECTS),
    });

    // Initialize the client to ensure messageBus is created
    await client.start();

    // Check redirect was called
    expect(mockGlobal.location.replace).toHaveBeenCalledWith(
      'http://test.com/2',
    );

    // Check if redirect info was stored in sessionStorage
    const storedValue = mockGlobal.sessionStorage.getItem(redirectStorageKey);
    expect(storedValue).not.toBeNull();

    if (storedValue) {
      const storedRedirects = JSON.parse(storedValue);
      expect(storedRedirects).toHaveProperty('test');
    }

    // Clear exposure tracking before simulating URL change
    mockExposureInternal.mockClear();
    mockExposure.mockClear();

    // Ensure messageBus exists before publishing
    if ((client as any).messageBus) {
      // Simulate URL change event after redirect
      (client as any).messageBus.publish('url_change', {});

      // Verify exposureInternal was called with the correct flag key
      expect(mockExposureInternal).toHaveBeenCalledTimes(1);
      expect(mockExposureInternal.mock.calls[0][0]).toBe('test');

      // Check that the sourceVariant parameter contains the expected properties
      const sourceVariant: any = mockExposureInternal.mock.calls[0][1];
      expect(sourceVariant).toBeDefined();
      expect(sourceVariant.variant).toBeDefined();
      expect(sourceVariant.variant.key).toBe('treatment');

      // Verify sessionStorage was cleared after tracking
      expect(mockGlobal.sessionStorage.getItem(redirectStorageKey)).toBeNull();
    }
  });

  test('on non-targeted page, should not call exposure', () => {
    Object.defineProperty(global, 'location', {
      value: {
        href: 'http://non-targeted.com',
      },
      writable: true,
    });
    DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: JSON.stringify([
        createRedirectFlag(
          'test',
          'treatment',
          'http://test.com/2',
          undefined,
          DEFAULT_REDIRECT_SCOPE,
        ),
      ]),
      pageObjects: JSON.stringify(DEFAULT_PAGE_OBJECTS),
    });
    expect(mockExposure).not.toHaveBeenCalled();
  });

  test('remote evaluation - request web remote flags', async () => {
    const mockUser = { user_id: 'user_id', device_id: 'device_id' };
    jest.spyOn(ExperimentClient.prototype, 'getUser').mockReturnValue(mockUser);

    const initialFlags = [
      // remote flag
      createMutateFlag('test', 'treatment', [], [], 'remote'),
    ];

    const mockHttpClient = new MockHttpClient(JSON.stringify([]));

    await DefaultWebExperimentClient.getInstance(
      stringify(apiKey),
      {
        initialFlags: JSON.stringify(initialFlags),
        pageObjects: JSON.stringify(DEFAULT_PAGE_OBJECTS),
      },
      {
        httpClient: mockHttpClient,
      },
    ).start();

    expect(mockHttpClient.requestUrl).toBe(
      'https://flag.lab.amplitude.com/sdk/v2/flags?delivery_method=web',
    );
    // check flag fetch called with correct query param and header
    expect(mockHttpClient.requestHeader['X-Amp-Exp-User']).toBe(
      Base64.encodeURL(JSON.stringify(mockUser)),
    );
  });

  test('remote evaluation - fetch successful, antiflicker applied', async () => {
    const initialFlags = [
      // remote flag
      createMutateFlag(
        'test-2',
        'treatment',
        [DEFAULT_MUTATE_SCOPE],
        [],
        'remote',
      ),
      // local flag
      createMutateFlag('test-1', 'treatment', [DEFAULT_MUTATE_SCOPE]),
    ];
    const remoteFlags = [
      createMutateFlag('test-2', 'treatment', [DEFAULT_MUTATE_SCOPE]),
    ];
    const mockHttpClient = new MockHttpClient(JSON.stringify(remoteFlags));

    await DefaultWebExperimentClient.getInstance(
      stringify(apiKey),
      {
        initialFlags: JSON.stringify(initialFlags),
        pageObjects: JSON.stringify({
          'test-1': createPageObject(
            'A',
            'url_change',
            undefined,
            'http://test.com',
          ),
          'test-2': createPageObject(
            'A',
            'url_change',
            undefined,
            'http://test.com',
          ),
        }),
      },
      {
        httpClient: mockHttpClient,
      },
    ).start();

    // check local flag variant actions called before remote fetch
    expect(mockExposure).toHaveBeenCalledWith('test-1');
    expect(antiFlickerSpy).toHaveBeenCalledTimes(1);
    // check remote flag variant actions called after successful fetch
    expect(mockExposure).toHaveBeenCalledTimes(2);
    expect(mockExposure).toHaveBeenCalledWith('test-2');
  });

  test('remote evaluation - local flag with remote dependency not applied before remote fetch', async () => {
    // Depth-2 chain: local-grandchild → local-dep → remote-parent.
    // initialFlags ordered [grandchild, dep, parent] — the adversarial ordering
    // that a single forEach pass would fail on, proving the fixed-point loop is needed.
    const remoteParentFlag = {
      ...createMutateFlag('remote-parent', 'treatment', [], [], 'remote'),
    };
    const localDepFlag = {
      ...createMutateFlag('local-dep', 'treatment', []),
      dependencies: ['remote-parent'],
    };
    const localGrandchildFlag = {
      ...createMutateFlag('local-grandchild', 'treatment', [
        DEFAULT_MUTATE_SCOPE,
      ]),
      dependencies: ['local-dep'],
    };
    const initialFlags = [localGrandchildFlag, localDepFlag, remoteParentFlag];
    const remoteFlags = [
      createMutateFlag('remote-parent', 'treatment', [], [], 'remote'),
    ];
    const mockHttpClient = new MockHttpClient(JSON.stringify(remoteFlags));

    const applyVariantsSpy = jest.spyOn(
      DefaultWebExperimentClient.prototype as any,
      'applyVariants',
    );

    await DefaultWebExperimentClient.getInstance(
      stringify(apiKey),
      {
        initialFlags: JSON.stringify(initialFlags),
        pageObjects: JSON.stringify({
          'remote-parent': createPageObject(
            'A',
            'url_change',
            undefined,
            'http://test.com',
          ),
          'local-dep': createPageObject(
            'A',
            'url_change',
            undefined,
            'http://test.com',
          ),
          'local-grandchild': createPageObject(
            'A',
            'url_change',
            undefined,
            'http://test.com',
          ),
        }),
      },
      {
        httpClient: mockHttpClient,
      },
    ).start();

    // The first applyVariants call (for local flags) must not include either transitive dep
    const firstCallFlagKeys: string[] =
      (applyVariantsSpy.mock.calls[0]?.[0] as { flagKeys?: string[] })
        ?.flagKeys ?? [];
    expect(firstCallFlagKeys).not.toContain('local-dep');
    expect(firstCallFlagKeys).not.toContain('local-grandchild');

    // Both should be applied in the remote pass (after fetch)
    const allCalledKeys: string[] = applyVariantsSpy.mock.calls.flatMap(
      (call) => (call[0] as { flagKeys?: string[] })?.flagKeys ?? [],
    );
    expect(allCalledKeys).toContain('local-dep');
    expect(allCalledKeys).toContain('local-grandchild');
  });

  test('remote evaluation - fetch fail, locally evaluate remote and local flags success', async () => {
    const initialFlags = [
      // remote flag
      createMutateFlag(
        'test-2',
        'treatment',
        [DEFAULT_MUTATE_SCOPE],
        [],
        'remote',
        true,
        {},
      ),
      // local flag
      createMutateFlag(
        'test-1',
        'treatment',
        [DEFAULT_MUTATE_SCOPE],
        [],
        'local',
        true,
        {},
      ),
    ];
    const remoteFlags = [createMutateFlag('test-2', 'treatment')];

    const mockHttpClient = new MockHttpClient(JSON.stringify(remoteFlags), 404);

    await DefaultWebExperimentClient.getInstance(
      stringify(apiKey),
      {
        initialFlags: JSON.stringify(initialFlags),
        pageObjects: JSON.stringify({
          'test-1': createPageObject(
            'A',
            'url_change',
            undefined,
            'http://test.com',
          ),
          'test-2': createPageObject(
            'A',
            'url_change',
            undefined,
            'http://test.com',
          ),
        }),
      },
      {
        httpClient: mockHttpClient,
      },
    ).start();
    // check local flag variant actions called
    expect(mockExposure).toHaveBeenCalledTimes(2);
    expect(mockExposure).toHaveBeenCalledWith('test-1');
    expect(antiFlickerSpy).toHaveBeenCalledTimes(1);
  });

  test('remote evaluation - fetch fail, test initialFlags variant actions called', async () => {
    const initialFlags = [
      // remote flag
      createMutateFlag(
        'test',
        'treatment',
        [DEFAULT_MUTATE_SCOPE],
        [],
        'remote',
      ),
    ];

    const mockHttpClient = new MockHttpClient('', 404);

    await DefaultWebExperimentClient.getInstance(
      stringify(apiKey),
      {
        initialFlags: JSON.stringify(initialFlags),
        pageObjects: JSON.stringify(DEFAULT_PAGE_OBJECTS),
      },
      {
        httpClient: mockHttpClient,
      },
    ).start();
    // check remote variant actions applied
    expect(mockExposure).toHaveBeenCalledTimes(1);
    expect(mockExposure).toHaveBeenCalledWith('test');
    expect(antiFlickerSpy).toHaveBeenCalledTimes(1);
  });

  test('remote evaluation - test preview successful, does not fetch remote flags', async () => {
    const mockGlobal = newMockGlobal({
      location: {
        href: 'http://test.com/',
        replace: jest.fn(),
        search: '?test=treatment&PREVIEW=true',
      },
    });
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    mockGetGlobalScope.mockReturnValue(mockGlobal);
    const initialFlags = [
      // remote flag
      createMutateFlag('test', 'treatment', [], [], 'remote'),
    ];
    const remoteFlags = [createMutateFlag('test', 'treatment')];
    const mockHttpClient = new MockHttpClient(JSON.stringify(remoteFlags), 200);
    const doFlagsMock = jest.spyOn(
      ExperimentClient.prototype as any,
      'doFlags',
    );
    await DefaultWebExperimentClient.getInstance(
      stringify(apiKey),
      {
        initialFlags: JSON.stringify(initialFlags),
        pageObjects: JSON.stringify(DEFAULT_PAGE_OBJECTS),
      },
      {
        httpClient: mockHttpClient,
      },
    ).start();

    // check remote fetch not called
    expect(doFlagsMock).toHaveBeenCalledTimes(0);
    expect(antiFlickerSpy).toHaveBeenCalledTimes(0);
  });

  test('remote evaluation - fetch successful, fetched flag overwrites initial flag', async () => {
    const initialFlags = [
      // remote flag
      createRedirectFlag(
        'test',
        'control',
        'http://test.com/2',
        undefined,
        DEFAULT_REDIRECT_SCOPE,
        undefined,
        'remote',
      ),
    ];
    const remoteFlags = [
      createRedirectFlag(
        'test',
        'treatment',
        'http://test.com/2',
        undefined,
        DEFAULT_REDIRECT_SCOPE,
      ),
    ];
    const mockHttpClient = new MockHttpClient(JSON.stringify(remoteFlags), 200);
    const mockGlobal = newMockGlobal();
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    mockGetGlobalScope.mockReturnValue(mockGlobal);

    const redirectStorageKey = `EXP_${apiKey.toString().slice(0, 10)}_REDIRECT`;

    const client = DefaultWebExperimentClient.getInstance(
      stringify(apiKey),
      {
        initialFlags: JSON.stringify(initialFlags),
        pageObjects: JSON.stringify(DEFAULT_PAGE_OBJECTS),
      },
      {
        httpClient: mockHttpClient,
      },
    );

    await client.start();

    // check treatment variant called
    expect(mockGlobal.location.replace).toHaveBeenCalledWith(
      'http://test.com/2',
    );

    // Check if redirect info was stored in sessionStorage
    const storedValue = mockGlobal.sessionStorage.getItem(redirectStorageKey);
    expect(storedValue).not.toBeNull();

    if (storedValue) {
      const storedRedirects = JSON.parse(storedValue);
      expect(storedRedirects).toHaveProperty('test');
    }

    // Clear exposure tracking before simulating URL change
    mockExposureInternal.mockClear();
    mockExposure.mockClear();

    // Simulate URL change event after redirect
    (client as any).messageBus.publish('url_change', {});

    // Verify exposureInternal was called with the correct flag key
    expect(mockExposureInternal).toHaveBeenCalledTimes(1);
    expect(mockExposureInternal.mock.calls[0][0]).toBe('test');

    // Check that the sourceVariant parameter contains the expected properties
    const sourceVariant: any = mockExposureInternal.mock.calls[0][1];
    expect(sourceVariant).toBeDefined();
    expect(sourceVariant.variant).toBeDefined();
    expect(sourceVariant.variant.key).toBe('treatment');

    // Verify sessionStorage was cleared after tracking
    expect(mockGlobal.sessionStorage.getItem(redirectStorageKey)).toBeNull();
  });

  test('scoped mutations - experiment active, both mutations active on same page', async () => {
    const initialFlags = [
      // remote flag
      createMutateFlag(
        'test',
        'treatment',
        [DEFAULT_MUTATE_SCOPE, DEFAULT_MUTATE_SCOPE],
        [],
      ),
    ];
    const client = DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: JSON.stringify(initialFlags),
      pageObjects: JSON.stringify(DEFAULT_PAGE_OBJECTS),
    });
    await client.start();
    expect(mockExposure).toHaveBeenCalledTimes(1);
    expect(mockExposure).toHaveBeenCalledWith('test');
    const appliedMutations = (client as any).appliedMutations;
    expect(Object.keys(appliedMutations).includes('test')).toBeTruthy();
    expect(
      Object.keys(appliedMutations['test']).includes('treatment'),
    ).toBeTruthy();
    expect(
      Object.keys(appliedMutations['test']['treatment']).includes('mutate'),
    ).toBeTruthy();
    expect(
      Object.keys(appliedMutations['test']['treatment']['mutate']).length,
    ).toEqual(2);
  });

  test('scoped mutations - experiment active, both mutations active on different pages', async () => {
    const initialFlags = [
      // remote flag
      createMutateFlag('test', 'treatment', [
        { metadata: { scope: ['A'] } },
        { metadata: { scope: ['B'] } },
      ]),
    ];
    const client = DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: JSON.stringify(initialFlags),
      pageObjects: JSON.stringify({
        test: {
          ...createPageObject('A', 'url_change', undefined, 'http://test.com'),
          ...createPageObject('B', 'url_change', undefined, 'http://test.com'),
        },
      }),
    });
    await client.start();
    expect(mockExposure).toHaveBeenCalledTimes(1);
    expect(mockExposure).toHaveBeenCalledWith('test');
    const appliedMutations = (client as any).appliedMutations;
    expect(Object.keys(appliedMutations).includes('test')).toBeTruthy();
    expect(
      Object.keys(appliedMutations['test']).includes('treatment'),
    ).toBeTruthy();
    expect(
      Object.keys(appliedMutations['test']['treatment']).includes('mutate'),
    ).toBeTruthy();
    expect(
      Object.keys(appliedMutations['test']['treatment']['mutate']).length,
    ).toEqual(2);
    expect(
      Object.keys(appliedMutations['test']['treatment']['mutate']),
    ).toEqual(['0', '1']);
  });

  test('Visual editor mode - active pages updated but variant actions not applied', () => {
    const mockGetGlobalScope = jest.spyOn(experimentCore, 'getGlobalScope');
    mockGetGlobalScope.mockReturnValue(
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-ignore
      newMockGlobal({
        location: {
          href: 'http://A.com',
          search: '?VISUAL_EDITOR=true',
        },
      }),
    );
    const test1Page = createPageObject(
      'A',
      'url_change',
      undefined,
      'http://A.com',
    );
    const test2Page = createPageObject(
      'B',
      'url_change',
      undefined,
      'http://B.com',
    );
    const client = DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: JSON.stringify([
        createMutateFlag('test-1', 'treatment', [{ metadata: {} }]),
        createMutateFlag('test-2', 'treatment', [{ metadata: {} }]),
      ]),
      pageObjects: JSON.stringify({
        'test-1': test1Page,
        'test-2': test2Page,
      }),
    });
    void client.start();
    let activePages = (client as any).activePages;
    expect(activePages).toEqual({ 'test-1': test1Page });
    (client as any).subscriptionManager.globalScope = newMockGlobal({
      location: {
        href: 'http://B.com',
      },
    });
    activePages = (client as any).activePages;
    (client as any).messageBus.publish('url_change', {});
    expect(activePages).toEqual({ 'test-2': test2Page });
    expect(mockExposure).toHaveBeenCalledTimes(0);
    const appliedMutations = (client as any).appliedMutations;
    expect(Object.keys(appliedMutations).length).toEqual(0);
  });

  test('scoped mutations - experiment active, subset of mutations active', async () => {
    const initialFlags = [
      createMutateFlag('test', 'treatment', [
        { metadata: { scope: ['B'] } },
        { metadata: { scope: ['A'] } },
      ]),
    ];
    const client = DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: JSON.stringify(initialFlags),
      pageObjects: JSON.stringify(DEFAULT_PAGE_OBJECTS),
    });
    await client.start();
    expect(mockExposure).toHaveBeenCalledTimes(1);
    expect(mockExposure).toHaveBeenCalledWith('test');
    const appliedMutations = (client as any).appliedMutations;
    expect(Object.keys(appliedMutations).includes('test')).toBeTruthy();
    expect(
      Object.keys(appliedMutations['test']).includes('treatment'),
    ).toBeTruthy();
    expect(
      Object.keys(appliedMutations['test']['treatment']).includes('mutate'),
    ).toBeTruthy();
    expect(
      Object.keys(appliedMutations['test']['treatment']['mutate']).length,
    ).toEqual(1);
    expect(
      Object.keys(appliedMutations['test']['treatment']['mutate']),
    ).toEqual(['1']);
  });

  test('scoped mutations - experiment active, neither mutation active', () => {
    const initialFlags = [
      // remote flag
      createMutateFlag('test', 'treatment', [
        { metadata: { scope: ['B'] } },
        { metadata: { scope: ['C'] } },
      ]),
    ];
    const client = DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: JSON.stringify(initialFlags),
      pageObjects: JSON.stringify(DEFAULT_PAGE_OBJECTS),
    });
    void client.start();
    expect(mockExposure).toHaveBeenCalledTimes(0);
    const appliedMutations = (client as any).appliedMutations;
    expect(Object.keys(appliedMutations).length).toEqual(0);
  });

  test('scoped mutations - experiment active, 1 active mutation with no scope, 1 mutation inactive', async () => {
    const initialFlags = [
      // remote flag
      createMutateFlag('test', 'treatment', [
        { metadata: {} },
        { metadata: { scope: ['B'] } },
      ]),
    ];
    const client = DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: JSON.stringify(initialFlags),
      pageObjects: JSON.stringify(DEFAULT_PAGE_OBJECTS),
    });
    await client.start();
    expect(mockExposure).toHaveBeenCalledTimes(1);
    expect(mockExposure).toHaveBeenCalledWith('test');
    const appliedMutations = (client as any).appliedMutations;
    expect(Object.keys(appliedMutations).includes('test')).toBeTruthy();
    expect(
      Object.keys(appliedMutations['test']).includes('treatment'),
    ).toBeTruthy();
    expect(
      Object.keys(appliedMutations['test']['treatment']).includes('mutate'),
    ).toBeTruthy();
    expect(
      Object.keys(appliedMutations['test']['treatment']['mutate']).length,
    ).toEqual(1);
    expect(
      Object.keys(appliedMutations['test']['treatment']['mutate']),
    ).toEqual(['0']);
  });

  test('page object - update activePages and applyVariants upon navigation', async () => {
    const mockGetGlobalScope = jest.spyOn(experimentCore, 'getGlobalScope');
    mockGetGlobalScope.mockReturnValue(
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-ignore
      newMockGlobal({
        location: {
          href: 'http://A.com',
        },
      }),
    );
    const test1Page = createPageObject(
      'A',
      'url_change',
      undefined,
      'http://A.com',
    );
    const test2Page = createPageObject(
      'B',
      'url_change',
      undefined,
      'http://B.com',
    );
    const client = DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: JSON.stringify([
        createMutateFlag('test-1', 'treatment', [{ metadata: {} }]),
        createMutateFlag('test-2', 'treatment', [{ metadata: {} }]),
      ]),
      pageObjects: JSON.stringify({
        'test-1': test1Page,
        'test-2': test2Page,
      }),
    });
    await client.start();
    expect(mockExposure).toHaveBeenCalledTimes(1);
    expect(mockExposure).toHaveBeenCalledWith('test-1');
    let appliedMutations = (client as any).appliedMutations;
    expect(Object.keys(appliedMutations).includes('test-1')).toBeTruthy();
    expect(
      Object.keys(appliedMutations['test-1']).includes('treatment'),
    ).toBeTruthy();
    expect(
      Object.keys(appliedMutations['test-1']['treatment']).includes('mutate'),
    ).toBeTruthy();
    const activePages = (client as any).activePages;
    expect(activePages).toEqual({ 'test-1': test1Page });
    expect(Object.keys(appliedMutations['test-1']['treatment']).length).toEqual(
      1,
    );
    (client as any).subscriptionManager.globalScope = newMockGlobal({
      location: {
        href: 'http://B.com',
      },
    });
    (client as any).messageBus.publish('url_change', {});
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(activePages).toEqual({ 'test-2': test2Page });
    expect(mockExposure).toHaveBeenCalledTimes(2);
    expect(mockExposure).toHaveBeenCalledWith('test-2');
    appliedMutations = (client as any).appliedMutations;
    expect(Object.keys(appliedMutations).includes('test-2')).toBeTruthy();
    expect(
      Object.keys(appliedMutations['test-2']).includes('treatment'),
    ).toBeTruthy();
    expect(
      Object.keys(appliedMutations['test-2']['treatment']).includes('mutate'),
    ).toBeTruthy();
    expect(Object.keys(appliedMutations['test-2']['treatment']).length).toEqual(
      1,
    );
  });

  test('applyVariants should fire stored redirect impressions', async () => {
    // Create a fresh mock global
    const mockGlobal = newMockGlobal({
      location: {
        href: 'http://test.com/2',
      },
    });
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    mockGetGlobalScope.mockReturnValue(mockGlobal);

    const redirectStorageKey = `EXP_${apiKey.toString().slice(0, 10)}_REDIRECT`;

    // Set up stored redirect data in sessionStorage using the lean StoredRedirectImpression format
    const storedRedirects = {
      'test-redirect': {
        variantKey: 'treatment',
        redirectUrl: 'http://test.com/2',
      },
    };
    mockGlobal.sessionStorage.setItem(
      redirectStorageKey,
      JSON.stringify(storedRedirects),
    );

    // Create client with some flags (not the stored redirect flag)
    const client = DefaultWebExperimentClient.getInstance(stringify(apiKey), {
      initialFlags: JSON.stringify([
        createMutateFlag('other-flag', 'treatment', [DEFAULT_MUTATE_SCOPE]),
      ]),
      pageObjects: JSON.stringify({
        'other-flag': createPageObject(
          'A',
          'url_change',
          undefined,
          'http://test.com',
        ),
      }),
    });

    // Clear exposure tracking before test
    mockExposureInternal.mockClear();
    mockExposure.mockClear();

    await client.start();

    // Wait for async operations to complete
    await new Promise((resolve) => setTimeout(resolve, 10));

    // Verify exposureInternal was called (once for redirect, once for other-flag)
    expect(mockExposureInternal).toHaveBeenCalledTimes(2);

    // Find the test-redirect call
    const redirectCall = mockExposureInternal.mock.calls.find(
      (call) => call[0] === 'test-redirect',
    );
    expect(redirectCall).toBeDefined();

    // Check that the sourceVariant parameter contains the expected properties
    if (redirectCall) {
      const sourceVariant: any = redirectCall[1];
      expect(sourceVariant).toBeDefined();
      expect(sourceVariant.variant).toBeDefined();
      expect(sourceVariant.variant.key).toBe('treatment');
    }

    // Verify sessionStorage was cleared
    expect(mockGlobal.sessionStorage.getItem(redirectStorageKey)).toBeNull();
  });

  describe('remote evaluation - flag already stored in session storage', () => {
    const sessionStorageMock = () => {
      let store = {};
      return {
        getItem: jest.fn((key) => store[key] || null),
        setItem: jest.fn((key, value) => {
          store[key] = value;
        }),
        removeItem: jest.fn((key) => {
          delete store[key];
        }),
        clear: jest.fn(() => {
          store = {};
        }),
      };
    };
    beforeEach(() => {
      Object.defineProperty(safeGlobal, 'sessionStorage', {
        value: sessionStorageMock(),
      });
    });
    afterEach(() => {
      safeGlobal.sessionStorage.clear();
    });
    test('evaluated, applied, and impression tracked, start updates flag in storage, applied, impression deduped', async () => {
      const apiKey = 'api1';
      const storageKey = `amp-exp-$default_instance-web-${apiKey}-flags`;
      // Create mock session storage with initial value
      const storedFlag = createMutateFlag(
        'test',
        'treatment',
        [DEFAULT_MUTATE_SCOPE],
        [],
        'local',
        false,
        {
          flagVersion: 2,
        },
      );
      safeGlobal.sessionStorage.setItem(
        storageKey,
        JSON.stringify({ test: storedFlag }),
      );
      const initialFlags = [
        createMutateFlag('test', 'treatment', [], [], 'remote', false, {
          flagVersion: 3,
        }),
      ];
      const remoteFlags = [
        createMutateFlag(
          'test',
          'treatment',
          [DEFAULT_MUTATE_SCOPE],
          [],
          'local',
          false,
          {
            flagVersion: 4,
          },
        ),
      ];
      const client = DefaultWebExperimentClient.getInstance(
        apiKey,
        {
          initialFlags: JSON.stringify(initialFlags),
          pageObjects: JSON.stringify(DEFAULT_PAGE_OBJECTS),
        },
        {
          httpClient: new MockHttpClient(JSON.stringify(remoteFlags), 200),
        },
      );
      const integrationManagerTrack = jest.spyOn(
        // eslint-disable-next-line @typescript-eslint/ban-ts-comment
        // @ts-ignore
        client.getExperimentClient().integrationManager,
        'track',
      );
      let version = client.getExperimentClient().variant('test')
        .metadata?.flagVersion;
      expect(version).toEqual(2);
      await client.start();
      version = client.getExperimentClient().variant('test')
        .metadata?.flagVersion;
      expect(version).toEqual(4);
      // check exposure tracked once
      expect(mockExposure).toHaveBeenCalledTimes(1);
      // Check remote flag store in storage
      const flags = JSON.parse(
        safeGlobal.sessionStorage.getItem(storageKey) as string,
      );
      expect(flags['test'].metadata.flagVersion).toEqual(4);
      expect(flags['test'].metadata.evaluationMode).toEqual('local');
      expect(integrationManagerTrack).toHaveBeenCalledTimes(1);
      const call = integrationManagerTrack.mock.calls[0][0] as {
        flag_key: string;
        metadata: Record<string, unknown>;
      };
      expect(call.flag_key).toEqual('test');
      expect(call.metadata.flagVersion).toEqual(2);
    });
    test('evaluated, applied, and impression tracked, start updates flag in storage, applied, impression re-tracked', async () => {
      const apiKey = 'api2';
      const storageKey = `amp-exp-$default_instance-web-${apiKey}-flags`;
      // Create mock session storage with initial value
      const storedFlag = createMutateFlag(
        'test',
        'treatment',
        [DEFAULT_MUTATE_SCOPE],
        [],
        'local',
        false,
        {
          flagVersion: 2,
        },
      );
      safeGlobal.sessionStorage.setItem(
        storageKey,
        JSON.stringify({ test: storedFlag }),
      );
      const initialFlags = [
        createMutateFlag(
          'test',
          'treatment',
          [DEFAULT_MUTATE_SCOPE],
          [],
          'remote',
          false,
          {
            flagVersion: 3,
          },
        ),
      ];
      const remoteFlags = [
        createMutateFlag(
          'test',
          'control',
          [DEFAULT_MUTATE_SCOPE],
          [],
          'local',
          false,
          {
            flagVersion: 4,
          },
        ),
      ];
      const client = DefaultWebExperimentClient.getInstance(
        apiKey,
        {
          initialFlags: JSON.stringify(initialFlags),
          pageObjects: JSON.stringify(DEFAULT_PAGE_OBJECTS),
        },
        {
          httpClient: new MockHttpClient(JSON.stringify(remoteFlags), 200),
        },
      );
      const integrationManagerTrack = jest.spyOn(
        // eslint-disable-next-line @typescript-eslint/ban-ts-comment
        // @ts-ignore
        client.getExperimentClient().integrationManager,
        'track',
      );
      let version = client.getExperimentClient().variant('test')
        .metadata?.flagVersion;
      expect(version).toEqual(2);
      await client.start();
      version = client.getExperimentClient().variant('test')
        .metadata?.flagVersion;
      expect(version).toEqual(4);
      // check exposure tracked once
      expect(mockExposure).toHaveBeenCalledTimes(2);
      // Check remote flag store in storage
      const flags = JSON.parse(
        safeGlobal.sessionStorage.getItem(storageKey) as string,
      );
      expect(flags['test'].metadata.flagVersion).toEqual(4);
      expect(flags['test'].metadata.evaluationMode).toEqual('local');
      expect(integrationManagerTrack).toHaveBeenCalledTimes(2);
      const call1 = integrationManagerTrack.mock.calls[0][0] as {
        flag_key: string;
        variant: string;
        metadata: Record<string, unknown>;
      };
      const call2 = integrationManagerTrack.mock.calls[1][0] as {
        flag_key: string;
        variant: string;
        metadata: Record<string, unknown>;
      };
      expect(call1.flag_key).toEqual('test');
      expect(call1.variant).toEqual('treatment');
      expect(call1.metadata.flagVersion).toEqual(2);
      expect(call2.flag_key).toEqual('test');
      expect(call2.variant).toEqual('control');
      expect(call2.metadata.flagVersion).toEqual(4);
    });
  });
});

test('feature experiment on global Experiment object', () => {
  expect(safeGlobal.Experiment).toBeDefined();
});

describe('helper methods', () => {
  beforeEach(() => {
    const mockGetGlobalScope = jest.spyOn(experimentCore, 'getGlobalScope');
    const mockGlobal = newMockGlobal();
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    mockGetGlobalScope.mockReturnValue(mockGlobal);
    apiKey++;
    jest.spyOn(uuid, 'UUID').mockReturnValue('mock');
    jest.clearAllMocks();
  });

  const originalLocation = global.location;

  afterEach(() => {
    Object.defineProperty(global, 'location', {
      value: originalLocation,
      writable: true,
    });
    jest.restoreAllMocks();
  });

  test('get active experiments on current page', async () => {
    Object.defineProperty(global, 'location', {
      value: {
        href: 'http://test.com',
      },
      writable: true,
    });
    jest.spyOn(experimentCore, 'getGlobalScope');
    const webExperiment = DefaultWebExperimentClient.getInstance(
      stringify(apiKey),
      {
        initialFlags: JSON.stringify([
          createMutateFlag(
            'targeted',
            'treatment',
            [DEFAULT_MUTATE_SCOPE],
            [],
            'local',
          ),
        ]),
        pageObjects: JSON.stringify({
          targeted: createPageObject(
            'A',
            'url_change',
            undefined,
            'http://test.com',
          ),
          'non-targeted': createPageObject(
            'A',
            'url_change',
            undefined,
            'http://not-targeted.com',
          ),
        }),
      },
    );
    await webExperiment.start();
    const activeExperiments = webExperiment.getActiveExperiments();
    expect(activeExperiments).toEqual(['targeted']);
  });

  test('get variants', () => {
    const targetedSegment = [
      {
        metadata: {
          segmentName: 'match segment',
        },
        variant: 'treatment',
      },
    ];
    const webExperiment = new DefaultWebExperimentClient(stringify(apiKey), {
      initialFlags: JSON.stringify([
        createRedirectFlag(
          'flag-1',
          'control',
          '',
          undefined,
          {},
          targetedSegment,
        ),
        createRedirectFlag('flag-2', 'control', '', undefined),
      ]),
      pageObjects: JSON.stringify({}),
    });
    const variants = webExperiment.getVariants();
    expect(variants['flag-1'].key).toEqual('treatment');
    expect(variants['flag-2'].key).toEqual('control');
  });
});
