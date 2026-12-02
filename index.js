const { Client, GatewayIntentBits, Partials } = require('discord.js');
const http = require('http');
require('dotenv').config();

// Render'ın ücretsiz Web Service olarak algılaması ve uyumaması için mini HTTP sunucusu
const PORT = process.env.PORT || 3000;
http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('Facebrowser Bot aktif ve calisiyor!\n');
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
    if (message.channel.id !== TARGET_CHANNEL_ID || message.author.bot) return;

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
