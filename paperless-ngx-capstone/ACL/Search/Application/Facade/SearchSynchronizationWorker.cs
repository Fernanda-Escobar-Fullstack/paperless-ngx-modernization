using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace SearchAcl.Api.Application.Facade;

public sealed class SearchSynchronizationWorker(
    SearchFacade facade,
    SearchAcl.Api.Application.Ports.ISearchSyncStatePort state,
    TimeSpan interval,
    ILogger<SearchSynchronizationWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await state.InitializeAsync(stoppingToken);
        using var timer = new PeriodicTimer(interval);
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await facade.PublishOutboxAsync(stoppingToken);
                await facade.SynchronizeAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception error)
            {
                logger.LogError("Search synchronization cycle failed ({FailureType}).", error.GetType().Name);
            }

            try
            {
                if (!await timer.WaitForNextTickAsync(stoppingToken)) break;
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
        }
    }
}
