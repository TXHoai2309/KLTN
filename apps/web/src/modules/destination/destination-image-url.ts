/** Add a bounded thumbnail only to canonical, versioned Cloudinary delivery URLs.
 * Legacy URLs and existing transformations retain their original identity. */
export function destinationThumbnail(url: string) {
  return url.replace(/^(https:\/\/res\.cloudinary\.com\/[a-zA-Z0-9_-]+\/image\/upload\/)(v\d+\/)/,
    "$1c_fill,w_640,h_400,q_auto,f_auto/$2");
}

/** Bounded-width delivery for canonical Cloudinary URLs (never upscales: c_limit); other URLs are returned unchanged. */
export function cloudinaryLimitWidth(url: string, width: number) {
  return url.replace(/^(https:\/\/res\.cloudinary\.com\/[a-zA-Z0-9_-]+\/image\/upload\/)(v\d+\/)/,
    `$1c_limit,w_${Math.round(width)},q_auto,f_auto/$2`);
}
