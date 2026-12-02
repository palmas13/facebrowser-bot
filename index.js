const { Client, GatewayIntentBits, Partials } = require('discord.js');
const { Groq } = require('groq-sdk');
const http = require('http');
require('dotenv').config();

// Render için mini HTTP sunucusu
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
    console.log(`Bot aktif! ${client.user.tag} olarak giriş yapıldı ve AI entegre edildi.`);
});

client.on('messageCreate', async (message) => {
    if (message.author.bot) return;

    // 1. AI SOHBET ÖZELLİĞİ: Bot herhangi bir kanalda etiketlendiğinde çalışır
    if (message.mentions.has(client.user)) {
        try {
            await message.channel.sendTyping();
            const userPrompt = message.content.replace(`<@!${client.user.id}>`, '').replace(`<@${client.user.id}>`, '').trim();
            
            if (!userPrompt) {
                await message.reply("Efendim? Los Santos sokaklarındayım, bana bir şeyler sorabilirsin!");
                return;
            }

            const chatCompletion = await groq.chat.completions.create({
                messages: [
                    {
                        role: "system",
                        content: "Sen GTA World (FiveM) rol yapma sunucusunda geçen Facebrowser platformunun akıllı, esprili ve Los Santos sokak kültürüne hakim yapay zeka asistanısın. Kısa, samimi ve RP odaklı Türkçe cevaplar ver."
                    },
                    {
                        role: "user",
                        content: userPrompt
                    }
                ],
                model: "llama-3.1-70b-versatile",
                temperature: 0.7,
                max_tokens: 300,
            });

            const aiResponse = chatCompletion.choices[0]?.message?.content || "Şu an bağlantı kurulamıyor, Los Santos trafiği yoğun galiba!";
            await message.reply(aiResponse);
        } catch (aiError) {
            console.error("AI Hatası Detayı:", aiError);
            await message.reply(`❌ Yapay zeka hata detayı: ${aiError.message || 'Bilinmeyen hata'}`);
        }
        return;
    }

    // 2. FACEBROWSER LİNK KONTROLÜ: Sadece hedef Facebrowser kanalında çalışır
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
                if (users.has(message.author.id)) {
                    userReacted = true;
                    break;
                }
            }

            if (!userReacted) {
                hasReactedToAll = false;
                break;
            }
        }

        if (!hasReactedToAll) {
            await message.delete();
            try {
                await message.author.send(
                    `❌ **Facebrowser Kuralı:** Paylaştığın post silindi!\nKendi Facebrowser postunu paylaşmadan önce lütfen <#${TARGET_CHANNEL_ID}> kanalındaki son paylaşımlardan en azından son 10 tanesine tepki vererek etkileşimde bulun.\n\nTepkileri verdikten sonra postunu tekrar paylaşabilirsin!`
                );
            } catch (dmError) {
                console.log(`${message.author.tag} kullanıcısının DM kutusu kapalı.`);
            }
            console.log(`${message.author.tag} kurala uymadı, postu silindi.`);
        } else {
            console.log(`${message.author.tag} kuralı sağladı.`);
        }
    } catch (error) {
        console.error("Bir hata oluştu:", error);
    }
});

client.login(process.env.DISCORD_TOKEN);
