using System.Collections.Concurrent;
using OcrAcl.Api.Application.Ports;
using OcrAcl.Api.Domain;

namespace OcrAcl.Api.Adapters;

public class InMemoryArtifactStore : IArtifactStore
{
    private sealed record StoredArtifact(ParseArtifact Artifact, DateTimeOffset ExpiresAt);
    private readonly ConcurrentDictionary<string, StoredArtifact> _items = new();
    private static readonly TimeSpan Retention = TimeSpan.FromHours(24);

    public string Save(ParseArtifact artifact)
    {
        var id = Guid.NewGuid().ToString("D");
        RemoveExpired();
        _items[id] = new StoredArtifact(artifact, DateTimeOffset.UtcNow + Retention);
        return $"/internal/ocr/artifacts/{id}";
    }

    public bool TryGet(string id, out ParseArtifact? artifact)
    {
        if (_items.TryGetValue(id, out var stored) && stored.ExpiresAt > DateTimeOffset.UtcNow)
        {
            artifact = stored.Artifact;
            return true;
        }
        _items.TryRemove(id, out _);
        artifact = null;
        return false;
    }

    private void RemoveExpired()
    {
        var now = DateTimeOffset.UtcNow;
        foreach (var item in _items)
            if (item.Value.ExpiresAt <= now) _items.TryRemove(item.Key, out _);
    }
}
