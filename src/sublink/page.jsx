/** @jsxRuntime automatic */
/** @jsxImportSource hono/jsx */
import { APP_NAME, APP_SUBTITLE } from "./constants.js";
import { createTranslator, resolveLanguage } from "./i18n/index.js";
import { Footer } from "./components/Footer.jsx";
import { Form } from "./components/Form.jsx";
import { Layout } from "./components/Layout.jsx";
import { Navbar } from "./components/Navbar.jsx";

export function ConverterPage({ basePath = "/sublink", lang = "zh-CN" }) {
  const currentLang = resolveLanguage(lang);
  const t = createTranslator(currentLang);

  return (
    <Layout
      title={`${APP_NAME} - 订阅链接转换工具`}
      description={`${APP_NAME} - 订阅链接转换工具`}
    >
      <div class="flex flex-col min-h-screen">
        <Navbar />
        <main class="flex-1">
          <div class="container mx-auto px-4 py-8 pt-24">
            <div class="text-center mb-12 pt-8">
              <h1 class="text-4xl md:text-5xl font-bold text-gray-900 dark:text-white mb-4 tracking-tight">
                {APP_NAME}
              </h1>
              <p class="text-lg text-gray-600 dark:text-gray-400 max-w-2xl mx-auto">
                {APP_SUBTITLE}，不保存到服务器。
              </p>
            </div>
            <Form t={t} lang={currentLang} basePath={basePath} />
          </div>
        </main>
        <Footer />
      </div>
    </Layout>
  );
}
