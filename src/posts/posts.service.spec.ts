import { PostsService } from '../../src/posts/posts.service';
function jsonResponse(body: unknown): Response {
    return new Response(JSON.stringify(body), {
        headers: { 'Content-Type': 'application/json' },
    });
}
function runGradingJob(service: PostsService): Promise<{ score: number; rawDistance: number }> {
    const gradingService = service as unknown as {
        runGradingJob: (
            baseUrl: string,
            apiKey: string,
            subject: string,
            teacherVideoId: string,
            studentVideoId: string,
        ) => Promise<{ score: number; rawDistance: number }>;
    };
    return gradingService.runGradingJob('http://media.test', 'key', 'subject', 'teacher', 'student');
}
describe('PostsService pose grading polling', () => {
    const originalMaxWait = process.env.POSE_GRADING_MAX_WAIT_MS;
    const originalPollInterval = process.env.POSE_GRADING_POLL_INTERVAL_MS;
    let service: PostsService;
    beforeEach(() => {
        jest.useFakeTimers();
        service = Object.create(PostsService.prototype) as PostsService;
        delete process.env.POSE_GRADING_MAX_WAIT_MS;
        delete process.env.POSE_GRADING_POLL_INTERVAL_MS;
    });
    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
        if (originalMaxWait === undefined) {
            delete process.env.POSE_GRADING_MAX_WAIT_MS;
        } else {
            process.env.POSE_GRADING_MAX_WAIT_MS = originalMaxWait;
        }
        if (originalPollInterval === undefined) {
            delete process.env.POSE_GRADING_POLL_INTERVAL_MS;
        } else {
            process.env.POSE_GRADING_POLL_INTERVAL_MS = originalPollInterval;
        }
    });
    it('continues polling through long-running jobs and returns the numeric grading result', async () => {
        const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValueOnce(jsonResponse({ job_id: 'job-1' }));
        fetchMock
            .mockResolvedValueOnce(jsonResponse({ status: 'running' }))
            .mockResolvedValueOnce(jsonResponse({ status: 'running' }))
            .mockResolvedValueOnce(
                jsonResponse({
                    status: 'success',
                    job_output: { score: 82.5, raw_distance: 0.18 },
                }),
            );
        const resultPromise = runGradingJob(service);
        const completion = expect(resultPromise).resolves.toEqual({ score: 82.5, rawDistance: 0.18 });
        await jest.runAllTimersAsync();
        await completion;
        expect(fetchMock).toHaveBeenCalledTimes(4);
    });
    it('fails with an explicit timeout instead of returning a zero score', async () => {
        process.env.POSE_GRADING_MAX_WAIT_MS = '2000';
        process.env.POSE_GRADING_POLL_INTERVAL_MS = '1000';
        const fetchMock = jest
            .spyOn(global, 'fetch')
            .mockResolvedValueOnce(jsonResponse({ job_id: 'job-2' }))
            .mockResolvedValueOnce(jsonResponse({ status: 'running' }));
        const resultPromise = runGradingJob(service);
        const completion = expect(resultPromise).rejects.toThrow('timed out after 2000 ms');
        await jest.runAllTimersAsync();
        await completion;
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });
    it('retries transient status-request errors', async () => {
        jest.spyOn(console, 'error').mockImplementation();
        const fetchMock = jest
            .spyOn(global, 'fetch')
            .mockResolvedValueOnce(jsonResponse({ job_id: 'job-retry' }))
            .mockRejectedValueOnce(new Error('temporary network failure'))
            .mockResolvedValueOnce(
                jsonResponse({
                    status: 'success',
                    job_output: { score: 75, raw_distance: 0.25 },
                }),
            );
        const resultPromise = runGradingJob(service);
        const completion = expect(resultPromise).resolves.toEqual({ score: 75, rawDistance: 0.25 });
        await jest.runAllTimersAsync();
        await completion;
        expect(fetchMock).toHaveBeenCalledTimes(3);
    });
    it('rejects a success response without a numeric score and distance', async () => {
        jest.spyOn(global, 'fetch')
            .mockResolvedValueOnce(jsonResponse({ job_id: 'job-3' }))
            .mockResolvedValueOnce(jsonResponse({ status: 'success', job_output: {} }));
        const resultPromise = runGradingJob(service);
        const completion = expect(resultPromise).rejects.toThrow('invalid score or raw_distance');
        await jest.advanceTimersByTimeAsync(3000);
        await completion;
    });
});