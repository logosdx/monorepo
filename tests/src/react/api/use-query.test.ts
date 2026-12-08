import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, StrictMode } from 'react';

import { FetchEngine } from '../../../../packages/fetch/src/index.ts';
import { useQuery } from '../../../../packages/react/src/api/use-query.ts';
import type { FetchFailure } from '../../../../packages/react/src/api/types.ts';
import { renderHook, flush } from '../_helpers.ts';

const jsonResponse = (data: unknown, status = 200) => new Response(
    JSON.stringify(data),
    { status, headers: { 'content-type': 'application/json' } }
);

const originalFetch = globalThis.fetch;

describe('@logosdx/react api: useQuery', () => {

    afterEach(() => {

        globalThis.fetch = originalFetch;
    });

    it('auto-fetches on mount and returns data (not full response)', async () => {

        globalThis.fetch = vi.fn().mockResolvedValue(
            jsonResponse({ users: ['alice', 'bob'] })
        );

        const engine = new FetchEngine({ baseUrl: 'https://api.test', retry: false });

        const { result, unmount } = renderHook(() =>
            useQuery<{ users: string[] }>(engine, '/users')
        );

        expect(result.current.loading).to.be.true;
        expect(result.current.data).to.be.null;
        expect(result.current.failure).to.be.null;

        await flush();

        expect(result.current.loading).to.be.false;
        expect(result.current.data).to.deep.equal({ users: ['alice', 'bob'] });
        expect(result.current.failure).to.be.null;

        unmount();
        engine.destroy();
    });

    it('sets failure with kind "http" on a non-2xx response', async () => {

        globalThis.fetch = vi.fn().mockResolvedValue(
            jsonResponse({ message: 'Not found' }, 404)
        );

        const engine = new FetchEngine({ baseUrl: 'https://api.test', retry: false });

        const { result, unmount } = renderHook(() =>
            useQuery(engine, '/missing')
        );

        await flush();

        const failure: FetchFailure<unknown> | null = result.current.failure;

        expect(result.current.loading).to.be.false;
        expect(result.current.data).to.be.null;
        expect(failure).to.not.be.null;
        expect(failure!.kind).to.equal('http');

        if (failure!.kind === 'http') {

            expect(failure!.response.status).to.equal(404);
        }

        unmount();
        engine.destroy();
    });

    it('sets failure with kind "transport" when the request cannot reach the server', async () => {

        globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));

        const engine = new FetchEngine({ baseUrl: 'https://api.test', retry: false });

        const { result, unmount } = renderHook(() =>
            useQuery(engine, '/missing')
        );

        await flush();

        const failure: FetchFailure<unknown> | null = result.current.failure;

        expect(result.current.loading).to.be.false;
        expect(result.current.data).to.be.null;
        expect(failure).to.not.be.null;
        expect(failure!.kind).to.equal('transport');

        if (failure!.kind === 'transport') {

            expect(failure!.error.isConnectionLost()).to.be.true;
        }

        unmount();
        engine.destroy();
    });

    it('re-fetches when reactive config changes', async () => {

        globalThis.fetch = vi.fn()
            .mockResolvedValueOnce(jsonResponse({ page: 1 }))
            .mockResolvedValueOnce(jsonResponse({ page: 2 }));

        const engine = new FetchEngine({ baseUrl: 'https://api.test', retry: false });

        let page = '1';

        const { result, rerender, unmount } = renderHook(() =>
            useQuery(engine, '/items', {
                reactive: { params: { page } },
            })
        );

        await flush();
        expect(result.current.data).to.deep.equal({ page: 1 });

        page = '2';
        rerender();
        await flush();

        expect(result.current.data).to.deep.equal({ page: 2 });
        expect(globalThis.fetch).toHaveBeenCalledTimes(2);

        unmount();
        engine.destroy();
    });

    it('does not fetch when skip is true', async () => {

        globalThis.fetch = vi.fn().mockResolvedValue(jsonResponse({ ok: true }));

        const engine = new FetchEngine({ baseUrl: 'https://api.test', retry: false });

        const { result, unmount } = renderHook(() =>
            useQuery(engine, '/skipped', { skip: true })
        );

        await flush();

        expect(result.current.loading).to.be.false;
        expect(result.current.data).to.be.null;
        expect(globalThis.fetch).not.toHaveBeenCalled();

        unmount();
        engine.destroy();
    });

    it('merges defaults and reactive config', async () => {

        globalThis.fetch = vi.fn().mockResolvedValue(jsonResponse({ ok: true }));

        const engine = new FetchEngine({ baseUrl: 'https://api.test', retry: false });

        const { unmount } = renderHook(() =>
            useQuery(engine, '/with-config', {
                defaults: { headers: { 'X-Custom': 'value' } },
                reactive: { params: { page: '1' } },
            })
        );

        await flush();

        const [url, options] = (globalThis.fetch as any).mock.calls[0];
        expect(url.toString()).to.include('page=1');
        expect(options.headers['X-Custom']).to.equal('value');

        unmount();
        engine.destroy();
    });

    it('refetch() re-executes the query', async () => {

        globalThis.fetch = vi.fn()
            .mockResolvedValueOnce(jsonResponse({ count: 1 }))
            .mockResolvedValueOnce(jsonResponse({ count: 2 }));

        const engine = new FetchEngine({ baseUrl: 'https://api.test', retry: false });

        const { result, unmount } = renderHook(() =>
            useQuery(engine, '/counter')
        );

        await flush();
        expect(result.current.data).to.deep.equal({ count: 1 });

        act(() => { result.current.refetch(); });
        await flush();

        expect(result.current.data).to.deep.equal({ count: 2 });
        expect(globalThis.fetch).toHaveBeenCalledTimes(2);

        unmount();
        engine.destroy();
    });

    it('cancel() aborts the in-flight request', async () => {

        globalThis.fetch = vi.fn().mockImplementation(
            () => new Promise(() => {})
        );

        const engine = new FetchEngine({ baseUrl: 'https://api.test', retry: false });

        const { result, unmount } = renderHook(() =>
            useQuery(engine, '/slow')
        );

        expect(result.current.loading).to.be.true;

        act(() => { result.current.cancel(); });
        await flush();

        expect(result.current.loading).to.be.true;

        unmount();
        engine.destroy();
    });

    it('cleans up in-flight request on unmount', async () => {

        globalThis.fetch = vi.fn().mockImplementation(
            () => new Promise(() => {})
        );

        const engine = new FetchEngine({ baseUrl: 'https://api.test', retry: false });

        const { unmount } = renderHook(() =>
            useQuery(engine, '/hang')
        );

        unmount();
        engine.destroy();
    });

    it('delivers data under StrictMode', async () => {

        // StrictMode remounts and refetches; each fetch needs its own unread
        // Response, and the remounted instance must still accept it.
        globalThis.fetch = vi.fn().mockImplementation(
            async () => jsonResponse(['row'])
        );

        const engine = new FetchEngine({ baseUrl: 'https://api.test', retry: false });

        const { result, unmount } = renderHook(
            () => useQuery<string[]>(engine, '/rows'),
            StrictMode
        );

        await flush();

        expect(result.current.loading).to.be.false;
        expect(result.current.data).to.deep.equal(['row']);
        expect(result.current.failure).to.be.null;

        unmount();
        engine.destroy();
    });
});
