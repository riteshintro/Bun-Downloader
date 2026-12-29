package io.github.riteshintro.bundownloader.ui.components

import androidx.annotation.DrawableRes
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import io.github.riteshintro.bundownloader.R
import io.github.riteshintro.bundownloader.ui.theme.LocalBunColors

private val Shadow = 3.dp

/** The app's look for the parts you act on: a dark outline and a hard shadow, like a sticker. */
@Composable
fun Modifier.sticker(fill: Color, corner: Dp = 14.dp): Modifier {
    val line = LocalBunColors.current.outline
    val shape = RoundedCornerShape(corner)
    return padding(end = Shadow, bottom = Shadow)
        .drawBehind {
            val move = Shadow.toPx()
            translate(move, move) { drawOutline(shape.createOutline(size, layoutDirection, this), line) }
        }
        .clip(shape)
        .background(fill)
        .border(1.5.dp, line, shape)
}

@Composable
fun BunCard(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) =
    Column(modifier.fillMaxWidth().sticker(MaterialTheme.colorScheme.surfaceContainer, 18.dp).padding(16.dp), content = content)

@Composable
fun BunButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    @DrawableRes icon: Int? = null,
    quiet: Boolean = false,
) {
    val colors = MaterialTheme.colorScheme
    val ink = if (quiet) colors.onSurface else colors.onPrimary
    Row(
        modifier
            .sticker(if (quiet) colors.surfaceContainerHigh else colors.primary, 24.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .heightIn(min = 48.dp)
            .padding(horizontal = 18.dp),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) {
            Icon(painterResource(icon), null, Modifier.size(20.dp), tint = ink)
            Spacer(Modifier.width(8.dp))
        }
        Text(text, color = ink, style = MaterialTheme.typography.labelLarge)
    }
}

@Composable
fun IconAction(@DrawableRes icon: Int, label: String, onClick: () -> Unit, modifier: Modifier = Modifier, tint: Color = LocalContentColor.current) =
    IconButton(onClick, modifier) { Icon(painterResource(icon), label, Modifier.size(22.dp), tint = tint) }

/** A video's or song's picture; its kind shows until the picture is there, or when it has none. */
@Composable
fun Cover(picture: Any?, audio: Boolean, modifier: Modifier = Modifier, corner: Dp = 10.dp) =
    Box(modifier.clip(RoundedCornerShape(corner)).background(MaterialTheme.colorScheme.surfaceContainerHighest), Alignment.Center) {
        Icon(
            painterResource(if (audio) R.drawable.ic_music else R.drawable.ic_film), null,
            Modifier.size(24.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        if (picture != null) AsyncImage(picture, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
    }

/** For an empty list: what goes here and how it gets there. */
@Composable
fun EmptyNote(title: String, text: String, modifier: Modifier = Modifier) =
    Column(modifier.fillMaxWidth().padding(24.dp), Arrangement.spacedBy(6.dp), Alignment.CenterHorizontally) {
        Text(title, style = MaterialTheme.typography.titleLarge)
        Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
