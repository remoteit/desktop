import React from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'
import { IDeviceProduct } from '../models/products'
import { ListItemLocation } from './ListItemLocation'
import { ListHorizontal } from './ListHorizontal'
import { Container } from './Container'
import { LoadingMessage } from './LoadingMessage'
import { Title } from './Title'
import { Gutters } from './Gutters'
import { ProductOptionMenu } from './ProductOptionMenu'

type Props = {
  product?: IDeviceProduct
  header?: React.ReactNode
  children?: React.ReactNode
}

export const ProductHeaderMenu: React.FC<Props> = ({ product, header, children }) => {
  const { t } = useTranslation()

  if (!product) return <LoadingMessage />

  const path = `/products/${product.id}`

  return (
    <Container
      gutterBottom
      bodyProps={{ verticalOverflow: true }}
      header={
        <>
          <Typography variant="h1" sx={{ alignItems: 'center' }}>
            <Title>{product.name || 'Unknown'}</Title>
            <ProductOptionMenu product={product} />
          </Typography>
          <Gutters top={null}>
            <Typography variant="body2" color="textSecondary">
              {product.platform?.name || `Platform ${product.platform?.id}`}
            </Typography>
          </Gutters>
          <ListHorizontal dense>
            <ListItemLocation
              title={t('productHeaderMenu.registration', 'Registration')}
              icon="terminal"
              iconColor="grayDarker"
              to={`${path}/registration`}
              match={[path, `${path}/registration`]}
              exactMatch
              dense
            />
            <ListItemLocation
              title={t('productHeaderMenu.details', 'Details')}
              icon="info-circle"
              iconColor="grayDarker"
              to={`${path}/details`}
              dense
            />
            <ListItemLocation
              title={t('productHeaderMenu.codes', 'Codes')}
              icon="key"
              iconColor="grayDarker"
              to={`${path}/codes`}
              dense
            />
          </ListHorizontal>
          {header}
        </>
      }
    >
      {children}
    </Container>
  )
}
