export const UPLOAD_URL_TTL_SECONDS = 2 * 60 * 60;

export function hasStorageConfig(env) {
  return Boolean(env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY && env.AWS_ENDPOINT_URL_S3 && env.AWS_REGION && env.S3_BUCKET);
}

export async function createS3Storage(env) {
  const {S3Client, PutObjectCommand, HeadObjectCommand, GetObjectCommand, CopyObjectCommand, DeleteObjectCommand, PutBucketCorsCommand, HeadBucketCommand} = await import('@aws-sdk/client-s3');
  const {getSignedUrl} = await import('@aws-sdk/s3-request-presigner');
  const endpoint = new URL(env.AWS_ENDPOINT_URL_S3);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password) throw Error('Invalid storage endpoint');
  const client = new S3Client({endpoint: endpoint.href, region: env.AWS_REGION, forcePathStyle: true, credentials: {accessKeyId: env.AWS_ACCESS_KEY_ID, secretAccessKey: env.AWS_SECRET_ACCESS_KEY}, requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED', maxAttempts: 2});
  const Bucket = env.S3_BUCKET;
  await client.send(new HeadBucketCommand({Bucket}));
  const origins = [...new Set([env.PUBLIC_ORIGIN || env.RENDER_EXTERNAL_URL, env.CATALOG_ORIGIN || 'https://tysoncca.github.io'].filter(Boolean).map(value => new URL(value).origin))];
  if (origins.length) await client.send(new PutBucketCorsCommand({Bucket,CORSConfiguration:{CORSRules:[{AllowedOrigins:origins,AllowedMethods:['GET','HEAD','PUT'],AllowedHeaders:['content-type','content-length','x-amz-*'],ExposeHeaders:['ETag','Content-Length','Content-Type','Content-Disposition'],MaxAgeSeconds:3600}]}}));
  return {
    origin: endpoint.origin,
    async signUpload(asset) {
      const command = new PutObjectCommand({Bucket, Key: asset.uploadKey, ContentType: asset.mime, ContentLength: asset.size});
      const signingDate = new Date();
      const url = await getSignedUrl(client, command, {signingDate, expiresIn: UPLOAD_URL_TTL_SECONDS, signableHeaders: new Set(['content-type', 'content-length'])});
      return {url, method: 'PUT', headers: {'Content-Type': asset.mime}, expiresAt: signingDate.getTime() + UPLOAD_URL_TTL_SECONDS * 1000};
    },
    async inspect(key) {
      const head = await client.send(new HeadObjectCommand({Bucket, Key: key}));
      return {size: Number(head.ContentLength), mime: String(head.ContentType || '').split(';')[0].toLowerCase(), etag: head.ETag};
    },
    async prefix(key) {
      const result = await client.send(new GetObjectCommand({Bucket, Key: key, Range: 'bytes=0-31'}));
      return Buffer.from(await result.Body.transformToByteArray());
    },
    async promote(asset, etag) {
      await client.send(new CopyObjectCommand({Bucket, Key: asset.key, CopySource: `${Bucket}/${asset.uploadKey.split('/').map(encodeURIComponent).join('/')}`, CopySourceIfMatch: etag, MetadataDirective: 'REPLACE', ContentType: asset.mime, ContentDisposition: disposition(asset), CacheControl: 'private, max-age=300'}));
    },
    async signDownload(asset) {
      return getSignedUrl(client, new GetObjectCommand({Bucket, Key: asset.key, ResponseContentType: asset.mime, ResponseContentDisposition: disposition(asset), ResponseCacheControl: 'private, max-age=300'}), {expiresIn: 300});
    },
    async delete(key) { await client.send(new DeleteObjectCommand({Bucket, Key: key})); },
  };
}

export function disposition(asset) {
  const ascii = asset.name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const utf8 = encodeURIComponent(asset.name).replace(/[!'()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase());
  return `${asset.kind === 'image' ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}
