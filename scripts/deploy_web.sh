#!/bin/bash
# Publish web/ to the S3 bucket behind CloudFront and clear the CDN cache. Prints the public URL.
# Run: scripts/deploy_web.sh   (uses AWS_PROFILE=sreekar, ap-south-1 unless set)
set -euo pipefail
cd "$(dirname "$0")/.."
export AWS_PROFILE=${AWS_PROFILE:-sreekar} AWS_REGION=${AWS_REGION:-ap-south-1}
out() { aws cloudformation describe-stacks --stack-name kohra --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }
BUCKET=$(out SiteBucket); DIST=$(out DistributionId); URL=$(out SiteUrl)
.venv/bin/python scripts/web_config.py
# route.json is a symlink to src/route.json; sync uploads the file it points to
aws s3 sync web/ "s3://$BUCKET/" --delete --exclude ".DS_Store" --cache-control "max-age=60" --only-show-errors
aws cloudfront create-invalidation --distribution-id "$DIST" --paths "/*" --query Invalidation.Status --output text
echo "$URL"
