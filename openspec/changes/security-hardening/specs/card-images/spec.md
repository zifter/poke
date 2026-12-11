## ADDED Requirements

### Requirement: The mirror pulls only catalog images

The image mirror SHALL download from the source and store in the bucket only URLs matching the catalog image patterns
for their host. For other URLs of allowed hosts the mirror SHALL serve only already stored images
and SHALL NOT call the source or write to the bucket. For the TCGplayer host, pulling SHALL NOT happen.

#### Scenario: A catalog card image

- **WHEN** `/img/images.pokemontcg.io/sv3pt5/173_hires.png` is requested and is not in the bucket
- **THEN** the mirror downloads it from the source, stores and serves it

#### Scenario: An arbitrary TCGplayer product

- **WHEN** `/img/tcgplayer-cdn.tcgplayer.com/product/<id>_400w.jpg` is requested and is not in the bucket
- **THEN** the response is 404; there is no source request and no bucket write

#### Scenario: A URL outside the pattern

- **WHEN** a URL of an allowed host of a different shape is requested (not an English TCGdex image, an extra path level, another extension)
- **THEN** the response is 404 without a source request
