import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams, useHistory } from 'react-router-dom'
import { useSelector } from 'react-redux'
import { Typography } from '@mui/material'
import { DEFAULT_SERVICE, IP_PRIVATE } from '@common/constants'
import { Icon } from '../../components/Icon'
import { Body } from '../../components/Body'
import { Notice } from '../../components/Notice'
import { Gutters } from '../../components/Gutters'
import { DataDisplay } from '../../components/DataDisplay'
import { Container } from '../../components/Container'
import { ServiceForm } from '../../components/ServiceForm'
import { LoadingMessage } from '../../components/LoadingMessage'
import { ProductServiceHeaderMenu } from '../../components/ProductServiceHeaderMenu'
import { productServiceDetailAttributes } from '../../components/ProductAttributes'
import { DeleteButton } from '../../buttons/DeleteButton'
import { IProductService } from '../../models/products'
import { dispatch, State } from '../../store'
import { getProductModel } from '../../selectors/products'

const formService = (service: IProductService): IService => ({
  ...DEFAULT_SERVICE,
  id: service.id,
  name: service.name,
  type: service.type?.name || '',
  typeID: service.type?.id ?? DEFAULT_SERVICE.typeID,
  host: service.host || IP_PRIVATE,
  port: service.port ?? undefined,
  enabled: service.enabled,
})

export const ProductServiceDetailPage: React.FC = () => {
  const { t } = useTranslation()
  const { productId, serviceId } = useParams<{ productId: string; serviceId: string }>()
  const history = useHistory()
  const { all: products } = useSelector(getProductModel)
  const applicationTypes = useSelector((state: State) => state.applicationTypes.all)
  const product = products.find(p => p.id === productId)
  const service = product?.services.find(s => s.id === serviceId)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()

  useEffect(() => {
    dispatch.applicationTypes.fetchAll()
  }, [])

  useEffect(() => setError(undefined), [serviceId])

  const handleDelete = async () => {
    if (!product || !service) return
    const success = await dispatch.products.removeService({
      productId: product.id,
      serviceId: service.id,
    })
    if (success) {
      history.push(`/products/${product.id}`)
    }
  }

  if (!product) {
    return (
      <Container gutterBottom>
        <Body center>
          <Icon name="exclamation-triangle" size="xxl" color="warning" />
          <Typography variant="h2" gutterBottom sx={{ marginTop: 2 }}>
            {t('productServiceDetailPage.productNotFound', 'Product not found')}
          </Typography>
        </Body>
      </Container>
    )
  }

  if (!service) {
    return (
      <Container gutterBottom>
        <Body center>
          <Icon name="exclamation-triangle" size="xxl" color="warning" />
          <Typography variant="h2" gutterBottom sx={{ marginTop: 2 }}>
            {t('productServiceDetailPage.serviceNotFound', 'Service not found')}
          </Typography>
          <Typography variant="body2" color="textSecondary" gutterBottom>
            {t('productServiceDetailPage.serviceMayHaveBeenRemoved', 'The service may have been removed.')}
          </Typography>
        </Body>
      </Container>
    )
  }

  return (
    <ProductServiceHeaderMenu
      product={product}
      service={service}
      action={
        <DeleteButton
          title={t('productServiceDetailPage.removeService', 'Remove Service')}
          icon="trash"
          onDelete={handleDelete}
          warning={
            <Notice severity="error" fullWidth>
              {t('productServiceDetailPage.removeServiceConfirmPrefix', 'Are you sure you want to remove the service')}{' '}
              <b>{service.name}</b>?{' '}
              {t('productServiceDetailPage.actionCannotBeUndone', 'This action cannot be undone.')}
            </Notice>
          }
        />
      }
    >
      {/* The API withholds the port, with the host, from a caller who can't manage the product: nothing to edit. */}
      {service.port == null ? (
        <Gutters>
          <Typography variant="subtitle2" color="textSecondary" gutterBottom>
            {t('productServiceDetailPage.details', 'Details')}
          </Typography>
          <DataDisplay product={product} productService={service} attributes={productServiceDetailAttributes} />
        </Gutters>
      ) : !applicationTypes.length ? (
        <LoadingMessage />
      ) : (
        <>
          {error && (
            <Gutters>
              <Notice severity="error" fullWidth gutterBottom>
                {error}
              </Notice>
            </Gutters>
          )}
          <ServiceForm
            service={formService(service)}
            compact
            hostPort
            thisDevice={false}
            editable
            disabled={saving}
            onSubmit={async form => {
              setError(undefined)
              setSaving(true)
              const updated = await dispatch.products.updateService({
                productId,
                serviceId: service.id,
                input: {
                  name: (form.name || '').trim(),
                  type: String(form.typeID),
                  host: form.host,
                  port: form.port || 1,
                  enabled: !!form.enabled,
                },
              })
              setSaving(false)
              if (!updated) {
                setError(t('productServiceDetailPage.failedToSaveService', 'Failed to save service'))
                return false
              }
              history.replace(`/products/${productId}/${updated.id}`)
            }}
            onCancel={() => history.push(`/products/${productId}`)}
            actionGuttersSize="xl"
          />
        </>
      )}
    </ProductServiceHeaderMenu>
  )
}
