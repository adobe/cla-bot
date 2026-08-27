/*
Copyright 2026 Adobe. All rights reserved.
This file is licensed to you under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License. You may obtain a copy
of the License at http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software distributed under
the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR REPRESENTATIONS
OF ANY KIND, either express or implied. See the License for the specific language
governing permissions and limitations under the License.
*/
const openWhisk = require('openwhisk');
jest.mock('openwhisk');

const receiver = require('../../receiver/receiver.js');

// Returns an openwhisk mock whose actions.invoke is the provided spy.
function mockOpenWhisk (invoke_spy) {
  openWhisk.mockImplementation(() => {
    return {
      actions: {
        invoke: invoke_spy
      }
    };
  });
}

describe('receiver action', function () {
  afterEach(() => {
    openWhisk.mockReset();
    jest.restoreAllMocks();
  });

  describe('ignored events', function () {
    it('should return 202 without dispatching if no pull_request property exists', async function () {
      const invoke_spy = jest.fn();
      mockOpenWhisk(invoke_spy);
      const result = await receiver.main({});
      expect(result.statusCode).toBe(202);
      expect(result.body).toContain('Ignored');
      expect(invoke_spy).not.toHaveBeenCalled();
    });

    it('should return 202 without dispatching if pull_request exists but action is not opened/reopened/synchronize', async function () {
      const invoke_spy = jest.fn();
      mockOpenWhisk(invoke_spy);
      for (const action of ['review_requested', 'edited', 'closed', 'labeled']) {
        const result = await receiver.main({ pull_request: { blah: true }, action });
        expect(result.statusCode).toBe(202);
        expect(result.body).toContain('Ignored');
      }
      expect(invoke_spy).not.toHaveBeenCalled();
    });

    it('should return 202 without dispatching for a merge_group event whose action is not checks_requested', async function () {
      const invoke_spy = jest.fn();
      mockOpenWhisk(invoke_spy);
      const result = await receiver.main({ merge_group: { head_sha: '12345' }, action: 'destroyed' });
      expect(result.statusCode).toBe(202);
      expect(result.body).toContain('Ignored');
      expect(invoke_spy).not.toHaveBeenCalled();
    });
  });

  describe('dispatched events', function () {
    it('should dispatch cla-checker non-blocking and return 202 for opened/reopened/synchronize', async function () {
      for (const action of ['opened', 'reopened', 'synchronize']) {
        const invoke_spy = jest.fn().mockResolvedValue({ activationId: 'abc' });
        mockOpenWhisk(invoke_spy);
        const result = await receiver.main({ pull_request: { blah: true }, action });
        expect(result.statusCode).toBe(202);
        expect(result.body).toContain('Accepted');
        expect(invoke_spy).toHaveBeenCalledTimes(1);
        const invoke_args = invoke_spy.mock.calls[0][0];
        expect(invoke_args.name).toBe('cla-checker');
        expect(invoke_args.blocking).toBe(false);
        expect(invoke_args.result).toBe(false);
      }
    });

    it('should dispatch cla-checker for a merge_group checks_requested event', async function () {
      const invoke_spy = jest.fn().mockResolvedValue({ activationId: 'abc' });
      mockOpenWhisk(invoke_spy);
      const result = await receiver.main({
        merge_group: { head_sha: '12345' },
        action: 'checks_requested'
      });
      expect(result.statusCode).toBe(202);
      expect(result.body).toContain('Accepted');
      expect(invoke_spy).toHaveBeenCalledTimes(1);
      const invoke_args = invoke_spy.mock.calls[0][0];
      expect(invoke_args.name).toBe('cla-checker');
      expect(invoke_args.blocking).toBe(false);
    });

    it('should forward the github payload but strip Adobe I/O Runtime web-action metadata', async function () {
      const invoke_spy = jest.fn().mockResolvedValue({ activationId: 'abc' });
      mockOpenWhisk(invoke_spy);
      const params = {
        pull_request: { user: { login: 'hiren' }, head: { sha: '12345' } },
        action: 'opened',
        installation: { id: '5431' },
        repository: { name: 'photoshop' },
        sender: { login: 'hiren' },
        __ow_headers: { 'x-github-event': 'pull_request' },
        __ow_method: 'post',
        __ow_path: '',
        __ow_body: 'rawbytes',
        __ow_query: ''
      };
      await receiver.main(params);
      const forwarded = invoke_spy.mock.calls[0][0].params;
      // the github payload is forwarded intact
      expect(forwarded.pull_request).toEqual(params.pull_request);
      expect(forwarded.action).toBe('opened');
      expect(forwarded.installation).toEqual(params.installation);
      expect(forwarded.repository).toEqual(params.repository);
      expect(forwarded.sender).toEqual(params.sender);
      // the runtime metadata is not forwarded
      expect(forwarded).not.toHaveProperty('__ow_headers');
      expect(forwarded).not.toHaveProperty('__ow_method');
      expect(forwarded).not.toHaveProperty('__ow_path');
      expect(forwarded).not.toHaveProperty('__ow_body');
      expect(forwarded).not.toHaveProperty('__ow_query');
    });
  });

  describe('dispatch failure', function () {
    it('should still return 202 (so GitHub does not retry-storm) if dispatching cla-checker throws', async function () {
      const invoke_spy = jest.fn().mockRejectedValue(new Error('runtime unavailable'));
      mockOpenWhisk(invoke_spy);
      const result = await receiver.main({ pull_request: { blah: true }, action: 'opened' });
      expect(result.statusCode).toBe(202);
      expect(result.body).toContain('failed to dispatch');
    });
  });
});
