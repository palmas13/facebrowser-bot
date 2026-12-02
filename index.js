const { Client, GatewayIntentBits, Partials } = require('discord.js');
const { Groq } = require('groq-sdk');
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

const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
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

            // Doğrudan Groq'un en kararlı modeli
            const chatCompletion = await groq.chat.completions.create({
                messages: [
                    { role: "system", content: "Sen GTA World sunucusunda geçen Facebrowser platformunun esprili asistanısın. Kısa ve samimi Türkçe cevaplar ver." },
                    { role: "user", content: userPrompt }
                ],
                model: "llama-3.3-70b-specdec",
                temperature: 0.7,
                max_tokens: 250,
            });

            const aiResponse = chatCompletion.choices[0]?.message?.content || "Los Santos trafiği yoğun, sonra sor!";
            await message.reply(aiResponse);
        } catch (aiError) {
            console.error("AI Hatası:", aiError);
            await message.reply("Los Santos'ta anlık bir sinyal kopukluğu oldu kanka, bir daha dene.");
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
