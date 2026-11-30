#!/usr/bin/env bash
set -euo pipefail
cp /run/secrets/es_password /runtime-secrets/es_password
cp /run/secrets/es_netrc /runtime-secrets/es_netrc
chown -R 1000:0 /runtime-secrets
chmod 750 /runtime-secrets
chmod 640 /runtime-secrets/es_password /runtime-secrets/es_netrc
cd /usr/share/elasticsearch
if [ ! -f /certificates/ca/ca.crt ]; then
  bin/elasticsearch-certutil ca --silent --pem --out /certificates/ca.zip
  unzip -q /certificates/ca.zip -d /certificates
fi
if [ ! -f /certificates/elasticsearch/elasticsearch.crt ]; then
  bin/elasticsearch-certutil cert --silent --pem --name elasticsearch \
    --dns elasticsearch,localhost --ip 127.0.0.1 \
    --ca-cert /certificates/ca/ca.crt --ca-key /certificates/ca/ca.key \
    --out /certificates/elasticsearch.zip
  unzip -q /certificates/elasticsearch.zip -d /certificates
fi
chown -R 1000:0 /certificates
find /certificates -type d -exec chmod 750 {} \;
find /certificates -type f -exec chmod 640 {} \;
