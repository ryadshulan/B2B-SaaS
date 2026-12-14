import type { NextConfig } from 'next';
const nextConfig: NextConfig = {
  reactStrictMode: true,
  rewrites() {
    return Promise.resolve([
      { source: '/api/v1/:path*', destination: 'http://127.0.0.1:3001/api/v1/:path*' },
    ]);
  },
};
export default nextConfig;
