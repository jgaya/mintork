/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ['playwright-core'],
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
}

export default nextConfig
