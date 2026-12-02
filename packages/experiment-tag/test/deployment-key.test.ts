import * as experimentCore from '@amplitude/experiment-core';
import { Experiment } from '@amplitude/experiment-js-client';

import { createMockGlobal, setupGlobalObservers } from './util/mocks';

import { consentGate } from 'src/consent/consent-gate';
import { DefaultWebExperimentClient } from 'src/experiment';
import { initialize } from 'src/index';
import { HttpClient } from 'src/preview/http';
import * as antiFlickerUtils from 'src/util/anti-flicker';
import * as urlUtils from 'src/util/url';

jest.mock('src/util/messenger', () => ({
  WindowMessenger: { setup: jest.fn() },
}));

setupGlobalObservers();

describe('deployment key', () => {
  let keyIndex = 0;
  let mockGlobal;

  beforeEach(() => {
    keyIndex++;
    jest.restoreAllMocks();
    jest.spyOn(experimentCore, 'isLocalStorageAvailable').mockReturnValue(true);
    mockGlobal = createMockGlobal();
    jest.spyOn(experimentCore, 'getGlobalScope').mockReturnValue(mockGlobal);
  });

  test('authenticates fetches with the deployment key and keeps the user provider on the project key', () => {
    const initSpy = jest.spyOn(Experiment, 'initialize');
    const apiKey = `project-key-${keyIndex}`;
    const deploymentKey = `client-deployment-${keyIndex}`;

    new DefaultWebExperimentClient(apiKey, {
      initialFlags: JSON.stringify([]),
      pageObjects: JSON.stringify({}),
      deploymentKey,
    });

    expect(initSpy).toHaveBeenCalledWith(
      deploymentKey,
      expect.objectContaining({ internalUserProviderApiKey: apiKey }),
    );
  });

  test('falls back to the project key without a deployment key', () => {
    const initSpy = jest.spyOn(Experiment, 'initialize');
    const apiKey = `project-key-${keyIndex}`;

    new DefaultWebExperimentClient(apiKey, {
      initialFlags: JSON.stringify([]),
      pageObjects: JSON.stringify({}),
      deploymentKey: '',
    });

    expect(initSpy).toHaveBeenCalledWith(apiKey, expect.anything());
  });

  test.each([
    [
      'the deployment key when one is set',
      'client-preview-key',
      'client-preview-key',
    ],
    [
      'the project key when the deployment key is empty',
      '',
      'project-preview-key',
    ],
  ])(
    'fetches preview configs with %s',
    (_label, deploymentKey, expectedKey) => {
      consentGate.reset();
      jest.spyOn(urlUtils, 'isPreviewMode').mockReturnValue(true);
      jest.spyOn(antiFlickerUtils, 'applyAntiFlickerCss').mockImplementation();
      const requestSpy = jest
        .spyOn(HttpClient, 'request')
        .mockResolvedValue({ status: 200, body: '{"flags":[]}' });
      jest.spyOn(DefaultWebExperimentClient, 'getInstance').mockReturnValue({
        start: jest.fn().mockResolvedValue(undefined),
      } as unknown as DefaultWebExperimentClient);

      initialize(
        'project-preview-key',
        { initialFlags: '[]', pageObjects: '{}', deploymentKey },
        {},
      );

      expect(requestSpy).toHaveBeenCalledWith(
        expect.stringContaining('/web/v1/configs'),
        'GET',
        expect.objectContaining({ Authorization: `Api-Key ${expectedKey}` }),
        null,
        expect.any(Number),
      );
    },
  );
});
