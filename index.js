const { Client, GatewayIntentBits, Partials } = require('discord.js');
const http = require('http');
require('dotenv').config();

const PORT = process.env.PORT || 3000;
http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('Facebrowser AI Bot aktif!\n');
}).listen(PORT, () => {
    console.log(`HTTP sunucusu ${PORT} portunda dinlemede.`);
});

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMessageReactions,
    ],
    partials: [Partials.Message, Partials.Channel, Partials.Reaction, Partials.User],
});

const TARGET_CHANNEL_ID = process.env.CHANNEL_ID;

client.once('ready', () => {
    console.log(`Bot aktif! ${client.user.tag} olarak giriş yapıldı.`);
});

client.on('messageCreate', async (message) => {
    if (message.author.bot) return;

    if (message.mentions.has(client.user)) {
        try {
            await message.channel.sendTyping();
            const userPrompt = message.content.replace(`<@!${client.user.id}>`, '').replace(`<@${client.user.id}>`, '').trim();
            
            if (!userPrompt) {
                await message.reply("Efendim? Los Santos sokaklarındayım, bana bir şeyler sorabilirsin!");
                return;
            }

            // Doğrudan Groq API'sine fetch ile istek atıyoruz (Model hatasını tamamen ortadan kaldırır)
            const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
                method: "POST",
                headers: {
                    "Authorization": `Bearer ${process.env.GROQ_API_KEY}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    model: "llama-3.1-8b-instant",
                    messages: [
                        { role: "system", content: "Sen GTA World sunucusunda geçen Facebrowser platformunun esprili asistanısın. Kısa ve samimi Türkçe cevaplar ver." },
                        { role: "user", content: userPrompt }
                    ],
                    temperature: 0.7,
                    max_tokens: 250
                })
            });

            const data = await response.json();
            
            // Eğer Groq hata döndürürse ekrana direkt yazdıralım
            if (data.error) {
                await message.reply(`❌ Groq API Hatası: ${data.error.message}`);
                return;
            }

            const aiResponse = data.choices?.[0]?.message?.content || "Cevap üretilemedi.";
            await message.reply(aiResponse);
        }
        return;
    }

    if (message.channel.id !== TARGET_CHANNEL_ID) return;

    try {
        const messages = await message.channel.messages.fetch({ limit: 11 });
        const recentMessages = Array.from(messages.values()).filter(m => m.id !== message.id).slice(0, 10);
        let hasReactedToAll = true;

        for (const targetMsg of recentMessages) {
            if (targetMsg.author.id === message.author.id) continue;
            let userReacted = false;
            for (const reaction of targetMsg.reactions.cache.values()) {
                const users = await reaction.users.fetch();
                if (users.has(message.author.id)) { userReacted = true; break; }
            }
            if (!userReacted) { hasReactedToAll = false; break; }
        }

        if (!hasReactedToAll) {
            await message.delete();
            try {
                await message.author.send(
                    `❌ **Facebrowser Kuralı:** Paylaştığın post silindi!\nKendi postunu atmadan önce <#${TARGET_CHANNEL_ID}> kanalındaki son 10 mesaja tepki vermelisin.`
                );
            } catch (e) {}
        }
    } catch (error) {
        console.error("Hata:", error);
    }
});

client.login(process.env.DISCORD_TOKEN);
