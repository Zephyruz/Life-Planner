import "./globals.css";
export const metadata = {title:"Life Planner · 同步测试",description:"虚构任务的跨设备验证"};
export default function RootLayout({children}:{children:React.ReactNode}) {
  return <html lang="zh-CN"><body>{children}</body></html>;
}