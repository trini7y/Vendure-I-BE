#!/bin/sh
set -eu

: "${S3_ACCESS_KEY_ID:?required}"
: "${S3_SECRET_ACCESS_KEY:?required}"
: "${S3_BUCKET:?required}"

mkdir -p /etc/seaweedfs

cat > /etc/seaweedfs/s3.json <<CONFIG
{
  "identities": [
    {
      "name": "vpi",
      "credentials": [
        {
          "accessKey": "${S3_ACCESS_KEY_ID}",
          "secretKey": "${S3_SECRET_ACCESS_KEY}"
        }
      ],
      "actions": ["Admin", "Read", "Write", "List", "Tagging"]
    },
    {
      "name": "anonymous",
      "actions": ["Read:${S3_BUCKET}/products/*"]
    }
  ]
}
CONFIG

exec weed server \
  -dir=/data \
  -ip=objectstore \
  -master.volumeSizeLimitMB=256 \
  -volume.max=10 \
  -filer \
  -s3 \
  -s3.port=8333 \
  -s3.config=/etc/seaweedfs/s3.json
