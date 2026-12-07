#!/bin/sh
set -eu

: "${S3_BUCKET:?required}"

echo "waiting for object store master..."
until echo "" | weed shell -master=objectstore:9333 >/dev/null 2>&1; do
  sleep 2
done

echo "s3.bucket.create -name ${S3_BUCKET}" | weed shell -master=objectstore:9333 || true
echo "object store ready: bucket '${S3_BUCKET}'"
