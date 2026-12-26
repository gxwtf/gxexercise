import createMDX from '@next/mdx'
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /**
   * 图片优化（`next/image` 的内置优化器，与主站 gxwtf_react 同一套参数）。
   *
   * 榜单头像的上游经常很慢（主站 /avatar 302、cravatar、图床、OSS…），原生 `<img>` 每次都由
   * **浏览器**去第三方拉原图，慢且完全没有复用。改用优化器后：
   *   ① 由本机去抓一次原图，缩到 32px 并存成 webp → 体积从几十上百 KB 掉到几 KB；
   *   ② 结果落盘在 `.next/cache/images` 并带长 Cache-Control，**第二个人开始直接吃缓存**；
   *   ③ 浏览器只跟本站打交道，不用再等第三方握手。
   *
   * remotePatterns 保留通配（题面/封面等 MDX 图片仍可能来自任意域名）；
   * 头像走不走优化器由 `RankAvatar` 里的 `src/lib/avatar-hosts.ts` 白名单决定。
   */
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '**',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'http',
        hostname: '**',
        port: '',
        pathname: '/**',
      }
    ],
    // 头像只有 32px，webp 足够；Next 16 要求显式列出允许的 quality
    formats: ['image/webp'],
    qualities: [75],
    // 头像几乎不变，缓存一天（缓存键是原图 URL，换头像后由 /avatar 302 重新抓取）
    minimumCacheTTL: 86_400,
    // 上游 /avatar 会 302 到 cravatar/OSS，跟两层就够，避免被重定向链拖慢
    maximumRedirects: 2,
  },
  // Configure `pageExtensions` to include markdown and MDX files
  pageExtensions: ['js', 'jsx', 'md', 'mdx', 'ts', 'tsx'],
  // Optionally, add any other Next.js config below
  transpilePackages: ['next-mdx-remote']
}

const withMDX = createMDX({
  // Add markdown plugins here, as desired
})

// Merge MDX config with Next.js config
export default withMDX(nextConfig)