using SearchAcl.Api.Application.Ports;
using SearchAcl.Api.Domain;
using StackExchange.Redis;

namespace SearchAcl.Api.Adapters;

public sealed class RedisStreamPublisher(IConnectionMultiplexer redis) : ISearchEventPublisherPort
{
    public async Task<string> PublishAsync(OutboxMessage message, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var id = await redis.GetDatabase().StreamAddAsync(message.Stream,
            [new NameValueEntry("payload", message.Payload)]);
        if (id.IsNullOrEmpty) throw new RedisException("Redis Streams did not return an event id.");
        return id.ToString();
    }
}
