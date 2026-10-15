import { isImageIcon } from "./icon-url";

// Native text glyphs: no icon library, downloads or image decoding required.
export const emojiPool = [...new Set(`🌐 📱 💻 🖥️ ⌨️ 🖱️ 📷 🎁 🧩 🗂️ 📊 💰 🏠 ✈️ 🍀 🌱 🌈 🐳 🐱 🐶 🦊 ☕ 🍜 🍎 🌙 ☀️ ❤️ ✅ 📌 🔗 🪄 🛰️ 🧪 🔬 🧰 🗃️ 📖 🎯 🏆 🧷 📍 🗒️ 📁 🧾 🪙 💳 📈 📉 🗓️ ⏰ 🤖 👾 🕹️ 🎧 🎤 📺 🧯 🛡️ 🔧 🔨 🪴 🌻 🍕 🍰 🍵 🧃 🚀 ⭐ ❄️ 🪐 🔮 🧊 🌍 🌎 🌏 🌕 🌖 🌗 🌘 🌑 🌒 🌓 🌔 🌟 ✨ ⚡ 🔥 💧 🌊 ☁️ ⛅ ⛈️ 🌤️ 🌥️ 🌦️ 🌧️ 🌨️ 🌩️ 🌪️ 🌫️ ☄️ 🌠 🌌 🌄 🌅 🌇 🌆 🏙️ 🌃 🌉 🌁 🏔️ ⛰️ 🌋 🗻 🏕️ 🏖️ 🏜️ 🏝️ 🏞️ 🌲 🌳 🌴 🌵 🌾 🌿 ☘️ 🍁 🍂 🍃 🌸 🌺 🌼 🌷 🌹 🪷 💐 🍄 🪸 🐭 🐹 🐰 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🦄 🐴 🦓 🦌 🦬 🐘 🦒 🦏 🦛 🐪 🐫 🦙 🦘 🦥 🦦 🦔 🐿️ 🦫 🦇 🐺 🐗 🐾 🐔 🐧 🐦 🐤 🐣 🦆 🦅 🦉 🦚 🦜 🦢 🦩 🕊️ 🐢 🐍 🦎 🐊 🐉 🦕 🦖 🐙 🦑 🦐 🦞 🦀 🐡 🐠 🐟 🐬 🦈 🐋 🦭 🐚 🪼 🦋 🐌 🐞 🐜 🐝 🪲 🦗 🕷️ 🕸️ 🦂 🍏 🍐 🍊 🍋 🍌 🍉 🍇 🍓 🫐 🍈 🍒 🍑 🥭 🍍 🥥 🥝 🍅 🥑 🥦 🥬 🥒 🌶️ 🫑 🌽 🥕 🫒 🧄 🧅 🥔 🍠 🥐 🥯 🍞 🥖 🥨 🧀 🥚 🍳 🧇 🥞 🥓 🍔 🍟 🌭 🥪 🌮 🌯 🥙 🥗 🥘 🍝 🍣 🍙 🍚 🍛 🍲 🥟 🥠 🍢 🍡 🍧 🍨 🍦 🥧 🧁 🎂 🍮 🍭 🍬 🍫 🍿 🍩 🍪 🍯 🥛 🫖 🧋 🧉 🧊 🥤 🏀 ⚽ 🏈 ⚾ 🥎 🎾 🏐 🏉 🥏 🎱 🏓 🏸 🏒 🏑 🥍 🏏 🪃 🥅 ⛳ 🪁 🏹 🎣 🤿 🥊 🥋 🎽 🛹 🛼 🛷 ⛸️ 🥌 🎿 🏂 🏄 🚣 🏊 🚴 🎨 🎭 🎪 🎬 🎼 🎹 🥁 🪘 🎷 🎺 🪗 🎸 🪕 🎻 🪈 🎲 ♟️ 🎮 🧸 🪆 🪀 🪄 🚗 🚕 🚙 🚌 🚎 🏎️ 🚓 🚑 🚒 🚐 🛻 🚚 🚛 🚜 🛵 🏍️ 🚲 🛴 🚂 🚆 🚇 🚊 🚝 🚄 🚅 🚈 🚁 🛩️ 🛸 🚢 ⛵ 🛶 🚤 🛥️ 🛳️ ⚓ 🛟 🗺️ 🧭 🧱 🪨 🪵 🛖 🏡 🏢 🏣 🏤 🏥 🏦 🏨 🏪 🏫 🏬 🏭 🏯 🏰 💒 🗼 🗽 ⛲ ⛺ 🎡 🎢 🎠 🛝 💎 🪁 🎈 🎀 🪅 🪔 🕯️ 💡 🔦 🏮 📔 📕 📗 📘 📙 📚 📓 📒 📃 📜 📄 📰 🔖 🏷️ ✉️ 📩 📬 📮 🗳️ ✏️ 🖋️ 🖌️ 🖍️ 📝 📎 🖇️ 📏 📐 ✂️ 🗄️ 🗑️ 🔒 🔓 🔑 🗝️ 🪚 🪛 🪜 ⚙️ 🗜️ ⚖️ 🦯 🔩 ⛓️ 🪝 🧲 🧱 🧫 🧬 🔭 📡 💊 🩺 🩻 🚪 🪞 🪟 🛏️ 🛋️ 🪑 🚿 🛁 🧹 🧺 🧻 🪣 🧼 🫧 🪥 🧽 🧴 🛎️ 🧿 🪬 🗿 🪧 🪪`.split(/\s+/))];

export function assignFallbackIcons(entries: ReadonlyArray<{ id: number; icon: string }>): Map<number, string> {
  const used = new Set(entries.map((entry) => entry.icon).filter(Boolean));
  const result = new Map<number, string>();
  for (const entry of [...entries].sort((a, b) => a.id - b.id)) {
    // Reserve explicit choices; image entries need a separate failure fallback.
    if (entry.icon && !isImageIcon(entry.icon)) continue;
    const start = Math.abs(entry.id) % emojiPool.length;
    let icon = emojiPool[start];
    for (let offset = 0; offset < emojiPool.length; offset++) {
      const candidate = emojiPool[(start + offset) % emojiPool.length];
      if (!used.has(candidate)) { icon = candidate; break; }
    }
    used.add(icon);
    result.set(entry.id, icon);
  }
  return result;
}
